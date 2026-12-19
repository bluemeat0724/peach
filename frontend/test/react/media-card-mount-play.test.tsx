import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MediaCard } from '../../src/react/components/media-card';
import type { MediaCardActions, MediaCardHelpers, MediaCardLayout, MediaItem } from '../../src/react/catalog-grid/types';
import {
  CLIENT_MOUNT_ROOTS_KEY, PLAYBACK_TARGET_KEY, setClientMount, setPlaybackTarget,
} from '../../src/player/client-mount-paths';
import { click, mount, settle } from './render';

const toastMock = vi.fn();
vi.mock('../../src/react/toaster', () => ({
  showToast: (...args: unknown[]) => toastMock(...args),
}));

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
const LAYOUT: MediaCardLayout = { active: false, size: 'small', portrait: false, javImage: 'cover' };
const HELPERS: MediaCardHelpers = {
  badgeHtml: () => '',
  titleHtml: (_item, raw) => raw,
  displayName: (_item, raw) => raw,
  tagLabel: tag => tag,
};
const makeActions = (): MediaCardActions => ({
  open: vi.fn(),
  openResource: vi.fn(),
  openShort: vi.fn(),
  openShorts: vi.fn(),
  openMix: vi.fn(),
  openEntity: vi.fn(),
  openUnowned: vi.fn(),
  toggleTag: vi.fn(),
  toggleSelection: vi.fn(),
  watchLater: vi.fn(async () => {}),
  rate: vi.fn(async () => {}),
  resourceOperation: vi.fn(async () => {}),
  mixRelated: vi.fn(async () => []),
  canFlip: () => false,
});

const videoItem = (extra: Partial<MediaItem> = {}): MediaItem => ({
  id: 42, name: 'sample.mp4', location: 'local', medium: 'video', has_thumb: true, ...extra,
});

beforeEach(() => {
  localStorage.removeItem(CLIENT_MOUNT_ROOTS_KEY);
  localStorage.removeItem(PLAYBACK_TARGET_KEY);
  toastMock.mockReset();
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(MAC);
});

describe('缩略图右下角本机挂载盘快捷播放按钮', () => {
  it('未选本机挂载盘时不渲染，切换后即时在稍后看旁显示', async () => {
    const actions = makeActions();
    const host = await mount(<MediaCard item={videoItem()} variant="grid" layout={LAYOUT} selected={false}
      selectMode={false} seekSeconds={10} helpers={HELPERS} actions={actions} onOpen={vi.fn()} />);
    expect(host.querySelector('[data-mount-play]')).toBeNull();
    await act(async () => { setPlaybackTarget('mount:iina') });
    const corner = host.querySelector('[data-media-later]');
    const buttons = [...(corner?.querySelectorAll('button') || [])];
    expect(buttons.map(node => node.hasAttribute('data-mount-play'))).toEqual([true, false]);
    await act(async () => { setPlaybackTarget('m3u') });
    expect(host.querySelector('[data-mount-play]')).toBeNull();
  });

  it('已配置映射时直接唤起本机 IINA，不触发打开详情', async () => {
    setPlaybackTarget('mount:iina');
    setClientMount('root-1', '/Volumes/MyNAS/Media');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      available: true, root_id: 'root-1', library_name: '电影', location: 'local',
      server_mount: '/Volumes/NAS/Media', relative_path: '2026/a b.mp4',
    }))));
    let launched = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { launched = this.href });
    const onOpen = vi.fn();
    const host = await mount(<MediaCard item={videoItem()} variant="grid" layout={LAYOUT} selected={false}
      selectMode={false} seekSeconds={10} helpers={HELPERS} actions={makeActions()} onOpen={onOpen} />);
    await click(host.querySelector('[data-mount-play]'));
    await settle();
    expect(onOpen).not.toHaveBeenCalled();
    expect(launched).toBe(`iina://open?url=${encodeURIComponent('/Volumes/MyNAS/Media/2026/a b.mp4')}`);
    expect(toastMock).toHaveBeenCalledWith('mount-play', expect.objectContaining({ alert: false }));
  });

  it('未配置映射时提示并提供去配置入口；在线、ISO、STRM 与回收站不显示按钮', async () => {
    setPlaybackTarget('mount:iina');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      available: true, root_id: 'root-unmapped', library_name: '新库', location: 'local',
      server_mount: '/Volumes/NAS/New', relative_path: 'a.mp4',
    }))));
    const onOpen = vi.fn();
    const host = await mount(<MediaCard item={videoItem()} variant="grid" layout={LAYOUT} selected={false}
      selectMode={false} seekSeconds={10} helpers={HELPERS} actions={makeActions()} onOpen={onOpen} />);
    await click(host.querySelector('[data-mount-play]'));
    await settle();
    expect(onOpen).not.toHaveBeenCalled();
    const call = toastMock.mock.calls.at(-1);
    expect(call?.[1]).toMatchObject({ alert: true });
    expect(call?.[1].html).toContain('新库');
    call?.[1].action?.run(document.createElement('button'));
    expect(onOpen).toHaveBeenCalledOnce();

    for (const ineligible of [
      videoItem({ location: 'online' }),
      videoItem({ name: 'disc.iso' }),
      videoItem({ name: 'cloud.strm' }),
      videoItem({ disposal: 'trash' }),
    ]) {
      const other = await mount(<MediaCard item={ineligible} variant="grid" layout={LAYOUT} selected={false}
        selectMode={false} seekSeconds={10} helpers={HELPERS} actions={makeActions()} onOpen={vi.fn()} />);
      expect(other.querySelector('[data-mount-play]')).toBeNull();
    }
  });
});
