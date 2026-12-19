import { beforeEach, expect, it } from 'vitest';
import {
  CLIENT_MOUNT_ROOTS_KEY, PLAYBACK_TARGET_KEY, getClientMount, getPlaybackTarget, iinaLocalFileUrl,
  joinClientMountPath, loadClientMounts, normalizeMountPrefix, setClientMount, setPlaybackTarget,
  subscribePlaybackTarget,
} from '../src/player/client-mount-paths';

beforeEach(() => {
  localStorage.removeItem(CLIENT_MOUNT_ROOTS_KEY);
  localStorage.removeItem(PLAYBACK_TARGET_KEY);
});

it('挂载目录只收以斜杠开头、没有越界段的绝对路径，并去掉尾部斜杠', () => {
  expect(normalizeMountPrefix(' /Volumes/NAS/Movies/ ')).toBe('/Volumes/NAS/Movies');
  expect(normalizeMountPrefix('/')).toBe('/');
  for (const bad of ['Volumes/NAS', '', '/a/../b', '/a/./b', '/a\\b', '/a\0b', 'C:\\x']) expect(normalizeMountPrefix(bad), bad).toBeNull();
});

it('拼接挂载目录与相对路径，任何一段越界都拒绝', () => {
  expect(joinClientMountPath('/Volumes/NAS/', '2026/ABC 001/a.mp4')).toBe('/Volumes/NAS/2026/ABC 001/a.mp4');
  expect(joinClientMountPath('/', 'a.mp4')).toBe('/a.mp4');
  for (const bad of ['', '/a.mp4', '../a.mp4', 'a/../b.mp4', 'a//b.mp4', 'a\\b.mp4', 'a/./b']) expect(joinClientMountPath('/Volumes/NAS', bad), bad).toBeNull();
  expect(joinClientMountPath('relative', 'a.mp4')).toBeNull();
});

it('IINA 链接把本地绝对路径整体编码，特殊字符不被当成查询参数', () => {
  const path = '/Volumes/NAS/片 库/a #1?x=%.mp4';
  const link = iinaLocalFileUrl(path);
  expect(link.startsWith('iina://open?url=%2F')).toBe(true);
  expect(new URL(link).searchParams.get('url')).toBe(path);
});

it('映射按存储根保存在浏览器里，留空即删除', () => {
  expect(getClientMount('root-a')).toBe('');
  setClientMount('root-a', '/Volumes/A/');
  setClientMount('root-b', '/Volumes/B');
  expect(loadClientMounts()).toEqual({ 'root-a': '/Volumes/A', 'root-b': '/Volumes/B' });
  setClientMount('root-a', '  ');
  expect(loadClientMounts()).toEqual({ 'root-b': '/Volumes/B' });
  setClientMount('root-b', '../bad');
  expect(getClientMount('root-b')).toBe('/Volumes/B');
  localStorage.setItem(CLIENT_MOUNT_ROOTS_KEY, '[1]');
  expect(loadClientMounts()).toEqual({});
});

it('外部播放器目标写入本地存储并通知订阅方', () => {
  let calls = 0;
  const off = subscribePlaybackTarget(() => { calls += 1 });
  expect(getPlaybackTarget()).toBe('');
  setPlaybackTarget('mount:iina');
  expect(getPlaybackTarget()).toBe('mount:iina');
  expect(calls).toBe(1);
  off();
  setPlaybackTarget('m3u');
  expect(calls).toBe(1);
});
