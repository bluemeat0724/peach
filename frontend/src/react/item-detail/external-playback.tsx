import { useEffect, useState } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { apiGet, apiSend } from '../../api';
import { SelectField } from '../components/select-field';
import { ErrorText, Help } from '../settings/section';
import { busyProps, useAction } from '../settings/use-action';
import { t } from '../../i18n';
import { serverLabel } from '../../core/server-text';
import { localMountPlayers, schemePlayers, type SchemePlayer } from '../../player/external-schemes';
import {
  getClientMount, getPlaybackTarget, joinClientMountPath, launchLocalUrl, normalizeMountPrefix, setClientMount,
  setPlaybackTarget, type ExternalMountInfo,
} from '../../player/client-mount-paths';
import { writeClipboardText } from '../../ui-kit/clipboard';
import iinaLogo from '../../../../resources/player-logos/iina.png?inline';
import infuseLogo from '../../../../resources/player-logos/infuse.png?inline';
import mpvLogo from '../../../../resources/player-logos/mpv.png?inline';
import mxPlayerLogo from '../../../../resources/player-logos/mxplayer.png?inline';
import nPlayerLogo from '../../../../resources/player-logos/nplayer.png?inline';
import potPlayerLogo from '../../../../resources/player-logos/potplayer.png?inline';
import vlcLogo from '../../../../resources/player-logos/vlc.png?inline';

type LocalPlayer = { id: string; label: string; label_code?: string };
const PLAYER_LOGOS = new Map([
  ['iina', iinaLogo], ['infuse', infuseLogo], ['mpv', mpvLogo], ['mxplayer', mxPlayerLogo],
  ['nplayer', nPlayerLogo], ['potplayer', potPlayerLogo], ['vlc', vlcLogo],
]);
const NETWORK_TARGETS = [
  ['m3u', t('catalog:externalPlayback.m3uPlaylist'), 'playlist'],
  ['url', t('catalog:externalPlayback.streamUrlVr'), 'link'],
] as const;
const localTarget = (item: LocalPlayer) =>
  [`local:${item.id}`, serverLabel(item.label_code ?? '', item.label), PLAYER_LOGOS.get(item.id) ?? 'monitor'] as const;
const schemeLabel = (player: SchemePlayer) => player.label || t('catalog:externalPlayback.androidChooser');
/** 链接调起的播放器按客户端平台给；本机已检测到的同名播放器走服务端打开，不重复列。 */
const schemeTargets = (players: LocalPlayer[] | null) =>
  schemePlayers(undefined, (players || []).map(item => item.id)).map(player => [`scheme:${player.id}`, player] as const);

/** 本机能直读挂载盘的播放器（远程访问的 Mac）；服务端已能直接在本机打开的同名播放器不重复列。 */
const mountTargets = (players: LocalPlayer[] | null) =>
  localMountPlayers(undefined, (players || []).map(item => item.id)).map(player => [`mount:${player.id}`, player] as const);

function savedTarget() {
  try { return getPlaybackTarget() || `local:${localStorage.getItem('peach.local-player.v1') || 'default'}` }
  catch { return 'local:default' }
}

export function ExternalPlayback({ id, networkOnly = false, onOpened }: { id: number; networkOnly?: boolean; onOpened?(): void }) {
  const [players, setPlayers] = useState<LocalPlayer[] | null>(null);
  const [player, setPlayer] = useState(savedTarget);
  const [links, setLinks] = useState<{ url: string; playlist: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [epoch, setEpoch] = useState(0);
  const [mountInfo, setMountInfo] = useState<ExternalMountInfo | null>(null);
  const [savedPrefix, setSavedPrefix] = useState('');
  const [draftPrefix, setDraftPrefix] = useState('');
  const [draftError, setDraftError] = useState('');
  const [editingMount, setEditingMount] = useState(false);
  const [copied, setCopied] = useState(false);
  const action = useAction();
  const mounting = player.startsWith('mount:');
  useEffect(() => {
    setMountInfo(null);
    setCopied(false);
    setDraftError('');
    setEditingMount(false);
    if (!mounting) return;
    const controller = new AbortController();
    apiGet<ExternalMountInfo>(`/api/external-mount-path?id=${id}`, controller.signal).then(info => {
      if (controller.signal.aborted) return;
      const saved = info.available ? getClientMount(info.root_id) : '';
      setSavedPrefix(saved);
      setDraftPrefix(saved);
      setEditingMount(info.available && !saved);
      setMountInfo(info);
    }).catch(cause => {
      if (!controller.signal.aborted) action.setError(String(cause.message || cause));
    });
    return () => controller.abort();
  }, [mounting, id]);
  const mountPlayer = mountTargets(players).find(([key]) => key === player)?.[1];
  const available = mountInfo && mountInfo.available ? mountInfo : null;
  const resolvedPath = available ? joinClientMountPath(savedPrefix, available.relative_path) : null;
  const draftPath = available ? joinClientMountPath(draftPrefix, available.relative_path) : null;
  const saveMapping = () => {
    const normalized = normalizeMountPrefix(draftPrefix);
    if (!available || normalized === null) { setDraftError(t('catalog:externalPlayback.localMountInvalid')); return }
    setClientMount(available.root_id, normalized);
    setSavedPrefix(normalized);
    setDraftPrefix(normalized);
    setDraftError('');
    setEditingMount(false);
    setCopied(false);
    action.setError('');
  };
  const copyPath = () => {
    if (resolvedPath) writeClipboardText(resolvedPath).then(() => setCopied(true)).catch(() => {});
  };
  const openMounted = () => {
    if (!mountInfo) return;
    if (!available) { action.setError(t('catalog:externalPlayback.localMountUnavailable')); return }
    if (!resolvedPath || !mountPlayer) {
      setEditingMount(true);
      action.setError(t('catalog:externalPlayback.localMountRequired'));
      return;
    }
    action.setError('');
    document.querySelector<HTMLVideoElement>('#stage video')?.pause();
    launchLocalUrl(mountPlayer.link(resolvedPath));
    onOpened?.();
  };
  useEffect(() => {
    const controller = new AbortController();
    const options = networkOnly ? Promise.resolve({ players: [] as LocalPlayer[] })
      : apiGet<{ players: LocalPlayer[] }>('/api/local-players', controller.signal);
    options.then(result => {
      if (controller.signal.aborted) return;
      setPlayers(result.players);
      setPlayer(current => {
        if (result.players.some(item => `local:${item.id}` === current) || NETWORK_TARGETS.some(([key]) => key === current)
          || schemeTargets(result.players).some(([key]) => key === current)
          || mountTargets(result.players).some(([key]) => key === current)) return current;
        if (result.players.length) return `local:${result.players[0]!.id}`;
        const scheme = current.startsWith('local:') ? 'scheme:' + current.slice(6) : '';
        return schemeTargets(result.players).some(([key]) => key === scheme) ? scheme : 'm3u';
      });
    }).catch(cause => {
      if (controller.signal.aborted) return;
      setPlayers([]);
      setPlayer(current => NETWORK_TARGETS.some(([key]) => key === current)
        || schemeTargets([]).some(([key]) => key === current)
        || mountTargets([]).some(([key]) => key === current) ? current : 'm3u');
      setLoadError(String(cause.message || cause));
    });
    return () => controller.abort();
  }, [epoch, networkOnly]);
  const open = () => {
    if (mounting) { openMounted(); return }
    void action.run('open', async signal => {
    if (player.startsWith('local:')) {
      const { opened } = await apiSend<{ opened: boolean }>(
        `/api/local-playback?id=${id}&player=${encodeURIComponent(player.slice(6))}`, {}, 'POST', signal,
      );
      return { opened };
    }
    const result = await apiSend<{ url: string; playlist: string }>(`/api/external-playback?id=${id}`, {}, 'POST', signal);
    return { url: new URL(result.url, location.origin).href, playlist: new URL(result.playlist, location.origin).href };
  }, result => {
    if ('opened' in result) {
      if (!result.opened) return;
      document.querySelector<HTMLVideoElement>('#stage video')?.pause();
      onOpened?.();
      return;
    }
    setLinks(result);
    if (player === 'url') return;
    const scheme = schemeTargets(players).find(([key]) => key === player)?.[1];
    const link = document.createElement('a');
    link.href = scheme ? scheme.link(result.url) : result.playlist;
    link.rel = 'noreferrer';
    document.body.append(link);
    link.click();
    link.remove();
  });
  };
  const custom = players?.find(item => item.id === 'custom');
  return <div data-local-playback="">
    <div data-local-playback-row="">
      <SelectField id={`external-player-${id}`} label={t('catalog:externalPlayback.externalPlayer')}
        options={[...(players || []).filter(item => item.id !== 'custom').map(localTarget),
          ...mountTargets(players).map(([key, item]) => [key, t('catalog:externalPlayback.localMountPlayer', { player: item.label }), PLAYER_LOGOS.get(item.id) ?? 'monitor'] as const),
          ...schemeTargets(players).map(([key, item]) => [key, schemeLabel(item), PLAYER_LOGOS.get(item.id) ?? 'external-link'] as const),
          ...NETWORK_TARGETS, ...(custom ? [localTarget(custom)] : [])]}
        value={player} disabled={players === null || !!action.busy} epoch={epoch * 2 + Number(players !== null)} onPick={value => {
          setPlayer(value);
          setLinks(null);
          action.setError('');
          setPlaybackTarget(value);
        }} />
      <Button variant="secondary" aria-label={t('catalog:externalPlayback.openInPlayer')} disabled={players === null || (mounting && mountInfo === null && !action.error)}
        {...busyProps(action.busy === 'open')} onClick={open}>{t('catalog:shared.open')}</Button>
    </div>
    {action.error || loadError ? <ErrorText>{action.error || loadError}</ErrorText> : null}
    {loadError ? <Button variant="secondary" disabled={!!action.busy}
      onClick={() => { setLoadError(''); setPlayers(null); setEpoch(value => value + 1) }}>{t('catalog:externalPlayback.redetect')}</Button> : null}
    {mounting && mountInfo && !available ? <Help>{t('catalog:externalPlayback.localMountUnavailable')}</Help> : null}
    {available && resolvedPath && !editingMount ? <>
      <div data-local-mount-path-row="">
        <Input label={t('catalog:externalPlayback.localMountPath')} value={resolvedPath} isReadOnly />
        <Button variant="secondary" onClick={copyPath}>{copied ? t('catalog:externalPlayback.copiedLocalPath') : t('catalog:externalPlayback.copyLocalPath')}</Button>
      </div>
      <div data-local-mount-actions="">
        <Button variant="secondary" size="small"
          onClick={() => { setDraftPrefix(savedPrefix); setDraftError(''); setEditingMount(true) }}>{t('catalog:externalPlayback.editMountMapping')}</Button>
      </div>
      <Help>{t('catalog:externalPlayback.localMountHint')}</Help>
    </> : null}
    {available && (!resolvedPath || editingMount) ? <div data-local-mount-config="">
      <Input label={t('catalog:externalPlayback.localMountRootLabel', { library: available.library_name })}
        placeholder="/Volumes/NAS/Movies" value={draftPrefix} onChange={value => { setDraftPrefix(value); setDraftError('') }} />
      {available.server_mount ? <Help>{t('catalog:externalPlayback.serverMountHint', { path: available.server_mount })}</Help> : null}
      {draftPath ? <span data-local-mount-preview="">{t('catalog:externalPlayback.localMountPreview', { path: draftPath })}</span> : null}
      {draftError ? <ErrorText>{draftError}</ErrorText> : null}
      <div data-local-mount-actions="">
        <Button variant="secondary" size="small" onClick={saveMapping}>{t('catalog:externalPlayback.saveMountMapping')}</Button>
        {available.server_mount.startsWith('/')
          ? <Button variant="secondary" size="small" onClick={() => { setDraftPrefix(available.server_mount); setDraftError('') }}>{t('catalog:externalPlayback.useServerMount')}</Button> : null}
        {savedPrefix ? <Button variant="secondary" size="small"
          onClick={() => { setEditingMount(false); setDraftPrefix(savedPrefix); setDraftError('') }}>{t('catalog:shared.cancel')}</Button> : null}
      </div>
    </div> : null}
    {links ? <>
      <Input label={t('catalog:externalPlayback.streamUrl')} value={links.url} isReadOnly />
      <Help>{player.startsWith('scheme:') ? t('catalog:externalPlayback.schemeHint') : t('catalog:externalPlayback.streamUrlHint')}</Help>
    </> : null}
  </div>;
}
