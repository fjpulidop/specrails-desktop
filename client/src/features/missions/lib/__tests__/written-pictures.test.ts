import { describe, expect, it } from 'vitest'
import cases from './written-picture-cases.json'
import { fileNameOf, rehypePictures } from '../written-pictures'

const image = (src: string, alt = '') => ({ type: 'element', tagName: 'img', properties: { src, alt }, children: [] })
const read = (...children: object[]) => {
  const tree = { type: 'root', children: [{ type: 'element', tagName: 'p', properties: {}, children }] }
  rehypePictures()(tree)
  return tree.children[0]!.children as Array<Record<string, unknown>>
}

describe('the pictures of a text', () => {
  it.each(cases.paths.filter(({ path }) => path !== null))('$of: it says its path and no address', ({ address, path }) => {
    expect(read(image(address, 'Sign in'))).toEqual([{ type: 'element', tagName: 'img', properties: { alt: 'Sign in', dataPath: path }, children: [] }])
  })

  it.each(cases.paths.filter(({ path }) => path === null))('$of: it is a link, and nothing is asked of it', ({ address }) => {
    expect(read(image(address, 'Sign in'))).toMatchObject([{ tagName: 'a', properties: { href: address }, children: [{ type: 'text', value: 'Sign in' }] }])
  })

  it('one of the internet without words says its file, or whose it is', () => {
    expect(['https://example.com/docs/sign%20in.png?size=2#a', '//example.com', 'https://example.com/%'].map((address) => (read(image(address))[0]!.children as Array<{ value: string }>)[0]!.value)).toEqual(['sign in.png', 'example.com', 'example.com'])
  })

  it('inside a link it is of the link: there is never a link in another', () => {
    const link = (...children: object[]) => ({ type: 'element', tagName: 'a', properties: { href: 'https://example.com' }, children })
    expect(read(link(image('a.png', 'One'), image('https://example.com/b.png', 'Two')))).toMatchObject([{ tagName: 'a', children: [{ tagName: 'img', properties: { dataPath: 'a.png', dataInLink: true } }, { type: 'text', value: 'Two' }] }])
  })

  it('a path says the name of its file, of any computer', () => {
    expect(['docs/sign-in.png', 'C:\\shop\\a.png', 'a#2.png', ''].map(fileNameOf)).toEqual(['sign-in.png', 'a.png', 'a#2.png', ''])
  })
})

describe('a file that is attached to the conversation', () => {
  it('is only its words where the text links to it, and its picture where the text shows it', () => {
    const link = { type: 'element', tagName: 'a', properties: { href: 'attachment:a-1' }, children: [{ type: 'text', value: 'The report' }] }
    const picture = { type: 'element', tagName: 'img', properties: { src: 'attachment:b-2', alt: 'The car' } }
    const tree = { type: 'root', children: [link, picture] }
    rehypePictures()(tree)
    expect(tree.children).toMatchObject([{ tagName: 'span', children: [{ value: 'The report' }] }, { tagName: 'img', properties: { dataPath: 'attachment:b-2', alt: 'The car' } }])
    expect(fileNameOf('attachment:b-2')).toBe('')
  })
})
