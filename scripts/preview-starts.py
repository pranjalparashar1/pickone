#!/usr/bin/env python3
"""Detect vocal-chorus start offsets (previewStart) for Apple Music 30s previews.

Streams each song's previewUrl in parallel, decodes to 16 kHz mono via ffmpeg,
scores every 7-second window by vocal-band (350-3200 Hz) RMS, syllabic
modulation (1.5-6.5 Hz), and vocal-to-total energy ratio, and writes
`previewStart` (seconds) into data/songs.json and data/cult/songs.json.

Requirements:
  - ffmpeg on PATH (e.g. `brew install ffmpeg` or `apt-get install ffmpeg`)
  - Python 3 with numpy and scipy (`pip3 install numpy scipy`)

Usage (from the repo root):
  python3 scripts/preview-starts.py
"""

import concurrent.futures
import json
import os
import subprocess
import tempfile
import time
import numpy as np
from scipy.signal import butter, sosfiltfilt

SR = 16000
SOS_VOC = butter(4, [350, 3200], btype="bandpass", fs=SR, output="sos")
SOS_SYL = butter(3, [1.5, 6.5], btype="bandpass", fs=40, output="sos")


def find_start(url: str) -> tuple[int, float, str | None]:
    last_err = None
    for _ in range(3):
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".m4a", delete=False) as tf:
                tmp_path = tf.name
            subprocess.run(
                ["curl", "-sSL", "--max-time", "20", "-o", tmp_path, url],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=True,
            )
            if os.path.getsize(tmp_path) < 5000:
                last_err = f"tiny file ({os.path.getsize(tmp_path)} bytes)"
                time.sleep(0.5)
                continue
            proc = subprocess.run(
                [
                    "ffmpeg",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-i",
                    tmp_path,
                    "-ac",
                    "1",
                    "-ar",
                    str(SR),
                    "-f",
                    "f32le",
                    "pipe:1",
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=True,
            )
            y = np.frombuffer(proc.stdout, dtype=np.float32)
            dur = len(y) / SR
            if dur < 10:
                return 0, dur, None

            yv = sosfiltfilt(SOS_VOC, y)
            hop = SR // 40  # 25 ms -> 40 Hz frame rate
            n = len(y) // hop
            y_f = y[: n * hop].reshape(n, hop)
            yv_f = yv[: n * hop].reshape(n, hop)

            rms_tot = np.sqrt(np.mean(y_f ** 2, axis=1) + 1e-10)
            rms_voc = np.sqrt(np.mean(yv_f ** 2, axis=1) + 1e-10)
            voc_ratio = rms_voc / (rms_tot + 1e-8)
            env_mod = np.abs(sosfiltfilt(SOS_SYL, rms_voc))

            v_norm = np.clip(rms_voc / (np.percentile(rms_voc, 95) + 1e-8), 0, 1.3)
            m_norm = np.clip(env_mod / (np.percentile(env_mod, 95) + 1e-8), 0, 1.3)
            frame_score = 0.45 * v_norm + 0.35 * m_norm + 0.20 * voc_ratio

            max_t = max(0, int(dur - 7.5))
            win_scores = []
            for t in range(max_t + 1):
                i0, i1, i_head = t * 40, (t + 7) * 40, (t + 2) * 40
                sc = 0.65 * float(np.mean(frame_score[i0:i1])) + 0.35 * float(
                    np.mean(frame_score[i0:i_head])
                )
                win_scores.append((t, sc))

            best_sc = max(sc for _, sc in win_scores)
            best_t = next(t for t, sc in win_scores if sc >= best_sc * 0.96)
            return best_t, dur, None
        except Exception as e:
            last_err = str(e)
            time.sleep(0.5)
        finally:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
    return 0, 0.0, last_err


def process_file(path: str) -> None:
    with open(path) as f:
        songs = json.load(f)

    targets = [(i, s["previewUrl"]) for i, s in enumerate(songs) if s.get("previewUrl")]
    t0 = time.time()
    moved = 0
    errors = 0
    first_err = None

    def worker(item):
        idx, url = item
        return idx, *find_start(url)

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for done, (idx, start_s, _dur, err) in enumerate(ex.map(worker, targets), 1):
            if err:
                errors += 1
                if first_err is None:
                    first_err = err
            if start_s > 0:
                songs[idx]["previewStart"] = start_s
                moved += 1
            else:
                songs[idx].pop("previewStart", None)
            if done % 100 == 0 or done == len(targets):
                print(
                    f"{path}: {done}/{len(targets)} ({time.time() - t0:.1f}s) moved={moved} errors={errors}",
                    flush=True,
                )

    with open(path, "w") as f:
        json.dump(songs, f, indent=2, ensure_ascii=False)
        f.write("\n")

    print(f"Updated {path}: {moved}/{len(targets)} songs moved off 0s (errors={errors})")
    if first_err:
        print(f"  First error: {first_err}")
    print()


if __name__ == "__main__":
    process_file("data/songs.json")
    process_file("data/cult/songs.json")
