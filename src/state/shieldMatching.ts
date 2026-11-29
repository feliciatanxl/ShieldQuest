export function assignOneUse<Key extends string, Value extends string>(
  draft: Readonly<Partial<Record<Key, Value>>>, slot: Key, value: Value,
) {
  const owner = (Object.keys(draft) as Key[]).find(other => other !== slot && draft[other] === value)
  const replaced = draft[slot]
  const next: Partial<Record<Key, Value>> = { ...draft }
  next[slot] = value
  if (owner !== undefined) {
    if (replaced !== undefined) next[owner] = replaced
    else delete next[owner]
  }
  return { next, owner, replaced }
}
