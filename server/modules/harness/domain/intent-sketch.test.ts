import { describe, expect, it } from 'vitest'
import { closeSketch } from './intent-sketch'

const wrongOf = (html: string): string => { const { sketch, wrong } = closeSketch({ html }); expect(sketch).toBeUndefined(); return wrong ?? '' }

describe('the sketch that comes with an Intent', () => {
  it('forbids itself to run or load anything before it says anything of its own', () => {
    const page = '\uFEFF<!DOCTYPE html>\n<html lang="es" class="dark"><head><style>p { color: red }</style></head><body><p>Olá</p></body></html>'
    const { sketch } = closeSketch({ html: page, note: '  The basket,\n with the notice ' })
    expect(sketch!.html).toMatch(/^<!doctype html>\s*<head>\s*<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">/)
    // The page itself is as it was drawn.
    expect(sketch!.html.endsWith(page.slice(1))).toBe(true)
    expect(sketch!.note).toBe('The basket, with the notice')
    expect(closeSketch('<p>Only a piece</p>').sketch).toEqual({ html: expect.stringContaining('<p>Only a piece</p>') })
  })
  it('may have what is part of the page', () => {
    for (const html of ['<a href="#">Pay</a><a href=#top>Up</a>', '<img src="data:image/png;base64,iVBORw0KGgo="><img src = \'data:image/svg+xml,%3Csvg%3E\'>', '<svg xmlns="http://www.w3.org/2000/svg"><use href="#cup"/><rect fill="url(#wood)"/></svg>',
      '<style>.cup { background: url("data:image/png;base64,AA==") } .a { transition: all .2s }</style>', '<div style="background:url(&quot;data:image/gif;base64,AA==&quot;)">On sale = yes</div>', '<button>Pay</button><input value="2"><select><option>One</option></select>']) {
      expect(closeSketch({ html }), html).toEqual({ sketch: { html: expect.stringContaining(html) } })
    }
  })
  it('is not kept when it would look broken, and says what it has and where', () => {
    expect(wrongOf('<p>\n<script src="https://example.com/a.js"></script>\n<script>go()</script>')).toBe('The sketch was not kept: it has a script (line 2: <script, and 1 more), an address outside it (line 2: src="https://example.com/a.js). It is one page that runs nothing and loads nothing: its styles inside it, its pictures as data:image, its links as #.')
    for (const [html, what] of [
      ['<button onclick="pay()">', 'something that runs (line 1: onclick=)'], ['<body\nonload = go()>', 'something that runs (line 1: onload =)'], ['<form action="#">', 'a form (line 1: <form)'], ['<iframe srcdoc="x">', 'a frame (line 1: <iframe)'],
      ['<object data="x.swf">', 'a frame (line 1: <object)'], ['<img src="logo.png">', 'an address outside it (line 1: src="logo.png)'], ['<img src=//example.com/a.png>', 'src=//example.com/a.png'], ['<a href="javascript:go()">', 'href="javascript:go()'], ['<a href="/admin">', 'href="/admin'],
      ['<a href="data:text/html,hello">', 'an address outside it'], ['<link rel="stylesheet" href="https://example.com/font.css">', 'href="https://example.com/font.css'], ['<svg><image xlink:href="https://example.com/a.svg"/></svg>', 'href="https://example.com/a.svg'],
      ['<style>\n\nbody { background: url( "https://example.com/a.png" ) }</style>', 'line 3: url( "https://example.com/a.png"'], ['<style>@import "theme.css";</style>', '@import "theme.css"'], ['<meta content="0;url=https://example.com" http-equiv="refresh">', 'an address outside it'],
    ] as const) expect(wrongOf(html), html).toContain(what)
  })
  it('has a size, is taken out when that is said, and is left alone when nothing is', () => {
    expect(closeSketch({ html: 'é'.repeat(32_768) }).sketch).toBeTruthy()
    expect(wrongOf('é'.repeat(32_769))).toBe('The sketch was not kept: it has 65538 bytes, and 65536 is the most.')
    for (const sent of [{}, { html: '  ' }, { html: 5 }, ['<p>'], 7]) expect(closeSketch(sent).wrong, JSON.stringify(sent)).toContain('it is { html, note? }')
    for (const sent of [null, '', false]) expect(closeSketch(sent)).toEqual({ sketch: null })
    expect(closeSketch(undefined)).toEqual({})
  })
})
