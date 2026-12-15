import { describe, expect, it } from 'vitest'
import { applyMsg, type RoomView, type ServerMsg } from './room'
import { cleanCode, isRoomCode } from './net'

const lobby: ServerMsg = {
  type: 'ROOM_STATE', roomCode: 'K7M2P', phase: 'lobby', hostId: 'a', mode: 'classic', startYear: 2024,
  players: [
    { id: 'a', name: 'Ana', cat: 0, connected: true, score: 0, locked: false },
    { id: 'b', name: 'Bo', cat: 1, connected: true, score: 0, locked: false },
  ],
  roundIndex: 0, rounds: 0, deadlineMs: null, you: 'b',
}
const song = (id: string) => ({ id, year: 2024, title: id, film: null, singers: [], videoId: id, clipStart: 0 })

describe('applyMsg', () => {
  it('follows a round from start to reveal', () => {
    let v = applyMsg(null, lobby) as RoomView
    expect(v.you).toBe('b')
    v = applyMsg(v, { type: 'ROUND_START', roundIndex: 0, year: 2024, songs: [song('x'), song('y')], deadlineMs: 5 })!
    expect(v.phase).toBe('playing')
    expect(v.round?.songs).toHaveLength(2)
    v = applyMsg(v, { type: 'PLAYER_LOCKED', playerId: 'a', lockedCount: 1, totalConnected: 2 })!
    expect(v.players.map((p) => p.locked)).toEqual([true, false])
    v = applyMsg(v, { type: 'ROUND_REVEAL', roundIndex: 0, ranking: [{ id: 'y', views: 9 }, { id: 'x', views: 1 }], picks: { a: 'y' }, winners: ['y'], scores: { a: 1, b: 0 }, nextAtMs: 20 })!
    expect(v.phase).toBe('reveal')
    expect(v.players.map((p) => [p.score, p.locked])).toEqual([[1, false], [0, false]])
    expect(v.round?.roundIndex).toBe(0)
  })

  it('marks the game over when no next round is coming', () => {
    let v = applyMsg(null, lobby)!
    v = applyMsg(v, { type: 'ROUND_START', roundIndex: 0, songs: [song('x'), song('y')], deadlineMs: 5 })!
    v = applyMsg(v, { type: 'ROUND_REVEAL', roundIndex: 0, ranking: [], picks: {}, winners: ['x'], scores: {}, nextAtMs: null })!
    expect(v.phase).toBe('ended')
    expect(v.deadlineMs).toBeNull()
  })

  it('ignores game messages before it knows the room', () => {
    expect(applyMsg(null, { type: 'PLAYER_LOCKED', playerId: 'a', lockedCount: 1, totalConnected: 2 })).toBeNull()
  })
})

describe('cleanCode', () => {
  it('upper-cases a typed code and drops spaces and dashes', () => {
    expect(cleanCode(' k7m-2p ')).toBe('K7M2P')
  })
  it('takes the code out of a pasted room link', () => {
    expect(cleanCode('https://pickonesong.pages.dev/r/k7m2p')).toBe('K7M2P')
    expect(cleanCode('join me https://pranjalparashar1.github.io/pickone/r/K7M2P/')).toBe('K7M2P')
  })
  it('keeps at most five characters, and only known ones count as a code', () => {
    expect(cleanCode('ABCDEFG')).toBe('ABCDE')
    expect(isRoomCode(cleanCode('k7m2p'))).toBe(true)
    expect(isRoomCode(cleanCode('O0I1L'))).toBe(false)
  })
})
