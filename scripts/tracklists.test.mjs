import { describe, expect, it } from 'vitest'
import { cleanSingers, parseTracks } from './tracklists.mjs'

describe('Wikipedia track lists', () => {
  it('reads piped links whole instead of stopping at the pipe inside them', () => {
    const text = `{{Track listing
| extra_column = Singer(s)
| title1 = [[Kal Ho Naa Ho (song)|Kal Ho Naa Ho]]
| extra1 = [[Sonu Nigam]]
| title2 = Maahi Ve
| extra2 = [[Sonu Nigam]], [[KK (singer)|KK]], [[Udit Narayan]] & [[Shankar Mahadevan]]
| title3 = It's The Time To Disco
| extra3 = Vasundhara Das, [[Shaan (singer)|Shaan]] and Loy Mendonsa
}}`
    expect(parseTracks(text)).toEqual([
      { title: 'Kal Ho Naa Ho', singers: ['Sonu Nigam'] },
      { title: 'Maahi Ve', singers: ['Sonu Nigam', 'KK', 'Udit Narayan', 'Shankar Mahadevan'] },
      { title: "It's The Time To Disco", singers: ['Vasundhara Das', 'Shaan', 'Loy Mendonsa'] },
    ])
  })

  it('cleans names cut off by the old parser', () => {
    expect(cleanSingers(['[[KK (singer)', 'Rap by: [[Badshah (rapper)', '[[Ajay–Atul', 'Shabbir Kumar }', '{{hlist', '04:41', 'A. R. Rahman'])).toEqual([
      'KK',
      'Badshah',
      'Ajay–Atul',
      'Shabbir Kumar',
      'A. R. Rahman',
    ])
  })
})
