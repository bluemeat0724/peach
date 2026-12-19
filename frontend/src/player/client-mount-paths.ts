/* 每台客户端自己的「存储根 → 本机挂载目录」映射，存在当前浏览器里。
 * 服务端只给存储根身份与相对路径；拼出的本机路径交给本机播放器直读挂载盘，不经服务端转发。 */

export const CLIENT_MOUNT_ROOTS_KEY = 'peach.client-mount-roots.v1';
export const PLAYBACK_TARGET_KEY = 'peach.playback-target.v1';

const targetListeners = new Set<() => void>();

export function getPlaybackTarget(): string {
  try { return localStorage.getItem(PLAYBACK_TARGET_KEY) || '' }
  catch { return '' }
}

export function setPlaybackTarget(target: string): void {
  try { localStorage.setItem(PLAYBACK_TARGET_KEY, target) } catch { /* 浏览器未允许保存偏好。 */ }
  targetListeners.forEach(listener => listener());
}

/** 订阅外部播放器偏好变化（同页切换或跨标签页修改），供列表卡片即时显隐挂载盘播放键。 */
export function subscribePlaybackTarget(listener: () => void): () => void {
  targetListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PLAYBACK_TARGET_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    targetListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** 通过临时链接触发客户端协议（如 `iina://open?url=...`）。 */
export function launchLocalUrl(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
}

export type ExternalMountInfo =
  | { available: false }
  | { available: true; root_id: string; library_name: string; location: string; server_mount: string; relative_path: string };

const badSegment = (part: string) => part === '.' || part === '..';

/** 本机挂载目录：以 `/` 开头的绝对路径，去掉尾部斜杠；写法不合规返回 null。 */
export function normalizeMountPrefix(raw: string): string | null {
  const text = raw.trim();
  if (!text.startsWith('/') || text.includes('\0') || text.includes('\\')) return null;
  if (text.split('/').some(badSegment)) return null;
  const trimmed = text.replace(/\/+$/, '');
  return trimmed || '/';
}

/** 挂载目录加相对路径；任何一段越界或为空都拒绝。 */
export function joinClientMountPath(prefix: string, relativePath: string): string | null {
  const base = normalizeMountPrefix(prefix);
  if (base === null || !relativePath || relativePath.startsWith('/') || relativePath.includes('\0') || relativePath.includes('\\')) return null;
  const segments = relativePath.split('/');
  if (segments.some(part => !part || badSegment(part))) return null;
  return `${base === '/' ? '' : base}/${segments.join('/')}`;
}

/** IINA 收到以 `/` 开头的路径时按本地文件打开，直读挂载盘。 */
export const iinaLocalFileUrl = (localPath: string) => `iina://open?url=${encodeURIComponent(localPath)}`;

export function loadClientMounts(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CLIENT_MOUNT_ROOTS_KEY) || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => typeof value === 'string')) as Record<string, string>;
  } catch { return {} }
}

export const getClientMount = (rootId: string) => loadClientMounts()[rootId] || '';

export function setClientMount(rootId: string, rawPrefix: string): Record<string, string> {
  const mounts = loadClientMounts();
  const normalized = normalizeMountPrefix(rawPrefix);
  if (!rawPrefix.trim()) delete mounts[rootId];
  else if (normalized !== null) mounts[rootId] = normalized;
  try { localStorage.setItem(CLIENT_MOUNT_ROOTS_KEY, JSON.stringify(mounts)) } catch { /* 浏览器未允许保存偏好。 */ }
  return mounts;
}
