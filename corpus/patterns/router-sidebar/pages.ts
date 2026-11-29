export type Page = { path: string; title: string; section: string };

const SECTIONS = ['Guides', 'Reference', 'Blog', 'Community'];

export const PAGES: Page[] = Array.from({ length: 200 }, (_, i) => ({
  path: `/page-${i + 1}`,
  title: `Page ${i + 1}`,
  section: SECTIONS[i % SECTIONS.length]!,
}));
