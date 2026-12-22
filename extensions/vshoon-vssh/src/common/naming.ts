/**
 * 대상 위치에 이미 같은 이름이 있으면 탐색기처럼 "이름 사본", "이름 사본 2" 식으로
 * 자동으로 겹치지 않는 이름을 만든다. SFTP 파일/폴더 붙여넣기와 세션 복사 양쪽에서 쓴다.
 */
export function pickAvailableName(name: string, existing: Set<string>): string {
  if (!existing.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0 && dot < name.length - 1;
  const base = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot) : '';
  let candidate = `${base} 사본${ext}`;
  let n = 2;
  while (existing.has(candidate)) {
    candidate = `${base} 사본 ${n}${ext}`;
    n++;
  }
  return candidate;
}

/**
 * Windows 탐색기의 새 폴더 동작처럼 "새 폴더", "새 폴더 (2)", "새 폴더 (3)" 순으로
 * 기존 항목과 겹치지 않는 새 폴더 이름을 고른다.
 */
export function pickNewFolderName(
  baseName: string,
  existingNames: Iterable<string>,
  caseInsensitive = false
): string {
  const normalize = (value: string) => (caseInsensitive ? value.toLowerCase() : value);
  const taken = new Set<string>();
  for (const name of existingNames) {
    taken.add(normalize(name));
  }
  if (!taken.has(normalize(baseName))) {
    return baseName;
  }
  let index = 2;
  while (true) {
    const candidate = `${baseName} (${index})`;
    if (!taken.has(normalize(candidate))) {
      return candidate;
    }
    index++;
  }
}
