export type Tab = { kind: 'library' } | { kind: 'book' | 'page'; objectId: string };
export type Workspace = {
  tabs: Tab[]; activeTab: Tab;
  readerPanels: { outlineWidth: number; knowledgeWidth: number; outlineCollapsed: boolean; knowledgeCollapsed: boolean };
};
export const initialWorkspace = (): Workspace => ({
  tabs: [{ kind: 'library' }], activeTab: { kind: 'library' },
  readerPanels: { outlineWidth: 264, knowledgeWidth: 424, outlineCollapsed: false, knowledgeCollapsed: false },
});
export const tabKey = (tab: Tab) => tab.kind === 'library' ? 'library' : tab.kind + ':' + tab.objectId;
function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === keys.sort().join(',');
}
export function validateWorkspace(value: unknown, resolves: (tab: Tab) => boolean = tab => tab.kind === 'library'): asserts value is Workspace {
  const fail = () => { throw new Error('invalid-workspace'); };
  if (!fields(value, ['tabs', 'activeTab', 'readerPanels'])) return fail();
  const validTab = (v: unknown): v is Tab => {
    if (!v || typeof v !== 'object') return false;
    const t = v as Tab;
    return ((t.kind === 'library' && fields(v, ['kind']))
      || ((t.kind === 'book' || t.kind === 'page') && fields(v, ['kind', 'objectId'])
      && typeof t.objectId === 'string' && t.objectId.length > 0)) && resolves(t);
  };
  if (!Array.isArray(value.tabs) || !value.tabs.length || !value.tabs.every(validTab) || !validTab(value.activeTab)) return fail();
  const keys = value.tabs.map(tabKey);
  if (new Set(keys).size !== keys.length || !keys.includes(tabKey(value.activeTab))) return fail();
  const p = value.readerPanels;
  if (!fields(p, ['outlineWidth', 'knowledgeWidth', 'outlineCollapsed', 'knowledgeCollapsed'])
    || !['outlineWidth', 'knowledgeWidth'].every(k => typeof p[k] === 'number' && Number.isFinite(p[k]) && p[k] > 0)
    || typeof p.outlineCollapsed !== 'boolean' || typeof p.knowledgeCollapsed !== 'boolean') return fail();
}
