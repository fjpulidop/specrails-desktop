// The columns of the page. The lists that are open share them, so that every title begins at the same place, and the first one is as wide as its
// longest state, whatever the language (subgrid; where the system has none, fixed ones). Under 48 rem of page there are only three: state, all the
// rest in reading order, and more. Under 32, the state goes over its title.

/** Wide: state, title, project, figures or pull request, its mission, more. For what has columns of its own: the page, and what a fold opens. */
export const COLUMNS = '@lg/schedule:grid @lg/schedule:grid-cols-[minmax(7.5rem,max-content)_minmax(0,1fr)_1.75rem] @lg/schedule:gap-x-4 @lg/schedule:[&>*]:col-span-full @3xl/schedule:grid-cols-[minmax(7.5rem,max-content)_minmax(0,1fr)_max-content_max-content_max-content_1.75rem]'
/** For what there is between them and the rows: it hands them on. */
export const SHARED = 'supports-[grid-template-columns:subgrid]:@lg/schedule:grid supports-[grid-template-columns:subgrid]:@lg/schedule:grid-cols-subgrid supports-[grid-template-columns:subgrid]:@lg/schedule:[&>*]:col-span-full'
export const ROW = 'grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-4 @lg/schedule:col-span-full @lg/schedule:grid-cols-[13.5rem_minmax(0,1fr)_1.75rem] @3xl/schedule:grid-cols-[13.5rem_minmax(0,1fr)_6.25rem_7.25rem_6rem_1.75rem] supports-[grid-template-columns:subgrid]:@lg/schedule:grid-cols-subgrid supports-[grid-template-columns:subgrid]:@3xl/schedule:grid-cols-subgrid'

/** The first line of a row is 24 px high, and everything in it is centred on it. */
export const CELL = {
  state: 'col-start-1 row-start-1 flex min-h-6 min-w-0 items-center',
  title: 'col-span-2 flex min-h-6 min-w-0 items-center @lg/schedule:col-span-1 @lg/schedule:col-start-2 @lg/schedule:row-start-1',
  /** Of a Spec of a chain, that has no "more" beside it. */
  member: 'col-span-2 flex min-h-6 min-w-0 items-baseline py-[0.1875rem] @lg/schedule:col-start-2 @lg/schedule:-col-end-1 @lg/schedule:row-start-1',
  titleAhead: '@3xl/schedule:col-span-1 @3xl/schedule:col-start-2',
  /** From its hour on it takes the room of its project too, which is then under it. */
  titleSince: '@3xl/schedule:col-span-2 @3xl/schedule:col-start-2',
  /** Everything of a row that goes under its title. */
  below: 'col-span-2 min-w-0 @lg/schedule:col-start-2 @lg/schedule:-col-end-1',
  /** Wide, what is in it goes each to its own column. */
  apart: 'col-span-2 flex min-w-0 @lg/schedule:col-start-2 @lg/schedule:-col-end-1 @3xl/schedule:contents',
  facts: '@3xl/schedule:col-start-2 @3xl/schedule:-col-end-1',
  project: '@3xl/schedule:col-start-3 @3xl/schedule:row-start-1 @3xl/schedule:min-w-[6.25rem]',
  figures: '@3xl/schedule:col-start-4 @3xl/schedule:row-start-1 @3xl/schedule:min-w-[5.75rem]',
  pull: '@3xl/schedule:col-start-4 @3xl/schedule:row-start-1 @3xl/schedule:min-w-[7.25rem]',
  mission: '@3xl/schedule:col-start-5 @3xl/schedule:row-start-1',
  more: 'col-start-2 row-start-1 justify-self-end @lg/schedule:col-start-3 @3xl/schedule:col-start-6',
} as const
