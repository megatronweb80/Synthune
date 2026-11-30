export function cmsRole(id, env = process.env) {
  if (!id) return null;
  const hasId = list => list?.split(',').some(value => value.trim() === id);
  if (hasId(env.SYNTHUNE_CMS_PUBLISHERS)) return 'publisher';
  if (hasId(env.SYNTHUNE_CMS_EDITORS)) return 'editor';
  return null;
}
