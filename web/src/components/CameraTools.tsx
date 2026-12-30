import { negativeName } from '../sensorRaw';
import { For, createSignal, createMemo, createEffect, onCleanup, type JSX } from 'solid-js';
import { ratedJpeg } from '../jpegRating';
import type { OpticalState } from '../cameraTelemetry';
import type { FirmwareStatus } from '../firmware';
import type { CapturedPhoto } from '../viewfinder';
import { say, tr } from '../i18n';
import { CloseIcon } from './Icons';

function BinaryDownload(props: { bytes: Uint8Array<ArrayBuffer>; name: string; type: string }) {
  const url = createMemo(() => {
    const raw = URL.createObjectURL(new Blob([props.bytes], { type: props.type }));
    onCleanup(() => URL.revokeObjectURL(raw));
    return raw;
  });
  return (
    <a href={url()} download={props.name}>
      {props.name.split('.').pop()}
    </a>
  );
}

// Encode only on download. A large gallery must not allocate a second
// full-resolution copy of every image on each render.
function downloadRating(photo: CapturedPhoto, link: HTMLAnchorElement) {
  if (photo.rating == null || !photo.dataUrl.startsWith('data:image/jpeg;')) return;
  const bytes = Uint8Array.from(atob(photo.dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
  const jpeg = ratedJpeg(bytes, photo.rating);
  if (!jpeg) return;
  const url = URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }));
  link.href = url;
  setTimeout(() => {
    if (link.href === url) link.href = photo.dataUrl;
    URL.revokeObjectURL(url);
  }, 1000);
}

export function MediaDownload(props: { photo: CapturedPhoto }) {
  return (
    <>
      {props.photo.heif && (
        <BinaryDownload bytes={props.photo.heif} name={props.photo.filename} type="image/heic" />
      )}
      {!props.photo.rawOnly && !props.photo.heif && (
        <a
          href={props.photo.dataUrl}
          download={props.photo.filename}
          onClick={(e) => downloadRating(props.photo, e.currentTarget)}
        >
          {tr('下载', 'Download')}
        </a>
      )}
      {props.photo.negative && (
        <BinaryDownload
          bytes={props.photo.negative}
          type={props.photo.negativeFormat === 'ARW' ? 'image/x-sony-arw' : 'image/x-adobe-dng'}
          name={negativeName(props.photo.filename, props.photo.negativeFormat)}
        />
      )}
    </>
  );
}

interface Props {
  status: FirmwareStatus;
  optics: OpticalState;
  webcamOn: boolean;
  onToggleWebcam: () => void;
  onLevel: (patch: Partial<OpticalState>) => void;
  onReset: () => void;
  onExport: () => void;
  onTrace: () => void;
  onImport: JSX.EventHandler<HTMLInputElement, Event>;
  inserted: boolean;
  charge: number | null;
  charging: boolean;
  recording: boolean;
  stopRecording: () => void;
  photos: CapturedPhoto[];
  recoverable: CapturedPhoto[];
  retry: (photo: CapturedPhoto) => void;
  current?: string;
  onRate: (ids: Set<string>, rating: number) => void;
  onPlay: (photo: CapturedPhoto) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
  onImportPhoto: JSX.EventHandler<HTMLInputElement, Event>;
}

export function CameraTools(props: Props) {
  const [filter, setFilter] = createSignal('all');
  const [batch, setBatch] = createSignal<Set<string> | null>(null);
  createEffect(() => {
    if (!props.inserted || props.photos.length === 0) setBatch(null);
  });
  // Keep hidden video elements and RAW/HEIF object URLs out of the
  // capture path. Closing the popover disposes the current media rows.
  const [galleryOpen, setGalleryOpen] = createSignal(false);
  const visible = createMemo(() => {
    if (!galleryOpen()) return [];
    const selected = filter();
    if (selected === 'all') return props.photos;
    return props.photos.filter((photo) =>
      selected === 'locked'
        ? photo.protected
        : selected === 'video'
          ? photo.video
          : !photo.video && (photo.rating ?? 0) === Number(selected),
    );
  });
  const cardSummary = () =>
    tr(
      `虚拟 SD 卡 · ${props.photos.length} 个文件`,
      `Virtual SD card · ${props.photos.length} ${props.photos.length === 1 ? 'file' : 'files'}`,
    );
  let backup!: HTMLInputElement;
  let image!: HTMLInputElement;
  const busy = createMemo(() => props.status.phase === 'loading' || props.status.phase === 'booting');
  return (
    <>
      {props.recording && (
        <button onClick={props.stopRecording} class="rec-stop">
          {tr('● 停止', '● Stop')}
        </button>
      )}
      <button popovertarget="sd-photos" disabled={!props.inserted} aria-label={cardSummary()}>
        SD · {props.inserted ? props.photos.length : '—'}
      </button>
      <section
        popover="auto"
        id="sd-photos"
        class="camera-popover"
        aria-label={tr(tr('SD 卡照片', 'SD card photos'), 'SD card photos')}
        on:beforetoggle={(event) => setGalleryOpen(event.newState === 'open')}
      >
        <header>
          <strong>{cardSummary()}</strong>
          <button
            popovertarget="sd-photos"
            popovertargetaction="hide"
            aria-label={tr(tr('关闭相册', 'Close gallery'), 'Close gallery')}
          >
            <CloseIcon />
          </button>
        </header>
        <div class="tool-row">
          <input
            ref={(el) => {
              image = el;
            }}
            hidden
            type="file"
            accept="image/jpeg,image/png"
            onChange={props.onImportPhoto}
          />
          <button onClick={() => image?.click()}>{tr('导入照片', 'Import photo')}</button>
          {props.photos.length > 0 && (
            <select
              aria-label={tr(tr('筛选文件', 'Filter files'), 'Filter files')}
              value={filter()}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">{tr('全部', 'All')}</option>
              <option value="locked">{tr('已保护', 'Protected')}</option>
              <option value="video">{tr('视频', 'Videos')}</option>
              {[5, 4, 3, 2, 1, 0].map((n) => (
                <option value={n}>{n ? '★'.repeat(n) : tr('未评级', 'Unrated')}</option>
              ))}
            </select>
          )}
          {props.photos.some((p) => (!p.rawOnly || p.negativeFormat) && !p.video) && (
            <button onClick={() => setBatch(batch() ? null : new Set())}>
              {batch() ? tr('取消多选', 'Cancel selection') : tr('批量评级', 'Rate several')}
            </button>
          )}
          {batch() && (
            <select
              aria-label={tr(tr('为所选照片评级', 'Rate the selected photos'), 'Rate the selected photos')}
              value=""
              disabled={!batch()?.size}
              onChange={(e) => {
                props.onRate(batch()!, Number(e.target.value));
                setBatch(null);
              }}
            >
              <option value="" disabled>
                {tr(`已选 ${batch()?.size} 张`, `${batch()?.size} selected`)}
              </option>
              {[5, 4, 3, 2, 1, 0].map((n) => (
                <option value={n}>{n ? '★'.repeat(n) : tr('清除评级', 'Clear rating')}</option>
              ))}
            </select>
          )}
          {!batch() && props.photos.length > 0 && (
            <button
              onClick={() => {
                if (
                  window.confirm(
                    tr(
                      '删除虚拟卡中所有未受保护的照片、RAW 文件和视频？',
                      'Delete all unprotected photos, RAW files and videos from the virtual card?',
                    ),
                  )
                )
                  props.onClear();
              }}
            >
              {tr('清空相册', 'Clear gallery')}
            </button>
          )}
        </div>
        <For each={galleryOpen() ? props.recoverable : []}>
          {(photo) => (
            <div class="tool-row">
              <span>
                {tr('未写入', 'Not written')} · {photo.filename}
              </span>
              <MediaDownload photo={photo} />
              <button onClick={() => props.retry(photo)}>{tr('重试写卡', 'Retry')}</button>
            </div>
          )}
        </For>
        {props.photos.length === 0 ? (
          <p>
            {tr(
              '开机后按机身快门或空格键拍摄。照片保存在此浏览器中。',
              'Turn the camera on, then press the shutter button or the space bar. Photos are saved in this browser.',
            )}
          </p>
        ) : (
          <div class="photo-grid">
            {!visible().length && <p>{tr('没有符合筛选条件的文件', 'No files match this filter')}</p>}
            <For each={visible()}>
              {(photo) => (
                <div>
                  <button
                    class="thumbnail"
                    aria-pressed={batch() ? batch()?.has(photo.id) : photo.id === props.current}
                    disabled={!!batch() && !!(photo.video || (photo.rawOnly && !photo.negativeFormat))}
                    popovertarget={batch() ? undefined : 'sd-photos'}
                    popovertargetaction="hide"
                    onClick={() => {
                      if (!batch()) return props.onPlay(photo);
                      const next = new Set(batch());
                      if (!next.delete(photo.id)) next.add(photo.id);
                      setBatch(next);
                    }}
                  >
                    {photo.video ? (
                      <video src={photo.dataUrl} preload="metadata" muted aria-label={photo.filename} />
                    ) : (
                      <img loading="lazy" decoding="async" src={photo.dataUrl} alt={photo.filename} />
                    )}
                  </button>
                  <div class="tool-row">
                    <MediaDownload photo={photo} />
                    {!!photo.rating && (
                      <span aria-label={photo.rating + tr(' 星', ' stars')}>★{photo.rating}</span>
                    )}
                    {batch() ? (
                      batch()?.has(photo.id) && <span>{tr('✓ 已选', '✓ Selected')}</span>
                    ) : (
                      <button disabled={photo.protected} onClick={() => props.onDelete(photo.id)}>
                        {photo.protected ? tr('已保护', 'Protected') : tr('删除', 'Delete')}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </For>
          </div>
        )}
      </section>
      <button
        popovertarget="camera-settings"
        class={props.webcamOn ? 'active' : ''}
        aria-label={props.webcamOn ? tr('设置 · 摄像头开启', 'Settings · webcam on') : tr('设置', 'Settings')}
      >
        {tr('设置', 'Settings')}
      </button>
      <section
        popover="auto"
        id="camera-settings"
        class="camera-popover"
        aria-label={tr(tr('相机设置', 'Camera settings'), 'Camera settings')}
      >
        <header>
          <strong>{tr('取景设置', 'Live view settings')}</strong>
          <button
            popovertarget="camera-settings"
            popovertargetaction="hide"
            aria-label={tr(tr('关闭设置', 'Close settings'), 'Close settings')}
          >
            <CloseIcon />
          </button>
        </header>
        <div class="tool-row">
          <button aria-pressed={props.webcamOn} onClick={props.onToggleWebcam}>
            {props.webcamOn ? tr('关闭摄像头', 'Turn webcam off') : tr('摄像头取景', 'Use webcam')}
          </button>
          <button
            aria-pressed={props.optics.showLevel}
            onClick={() => props.onLevel({ showLevel: !props.optics.showLevel })}
          >
            {tr('电子水平仪', 'Level gauge')}
          </button>
        </div>
        <p>
          {props.charge === null
            ? tr('电池已取出', 'Battery removed')
            : tr('模拟电量', 'Simulated battery') +
              ` ${props.charge}%` +
              (props.charging ? tr(' · USB 供电', ' · USB power') : '')}{' '}
          · {props.inserted ? tr('虚拟 SD 已插入', 'virtual SD inserted') : tr('未插卡', 'no card')}
        </p>
        {props.optics.showLevel && (
          <>
            {(['rollDeg', 'pitchDeg'] as const).map((key) => {
              const limit = key === 'rollDeg' ? 15 : 12;
              return (
                <label>
                  {key === 'rollDeg' ? tr('横滚', 'Roll') : tr('俯仰', 'Pitch')} {props.optics[key]}°
                  <input
                    type="range"
                    min={-limit}
                    max={limit}
                    step={0.5}
                    value={props.optics[key]}
                    onInput={(e) => props.onLevel({ [key]: Number(e.target.value) })}
                  />
                </label>
              );
            })}
            <button onClick={() => props.onLevel({ rollDeg: 0, pitchDeg: 0 })}>{tr('归零', 'Reset')}</button>
          </>
        )}
        <details>
          <summary>{tr('固件与备份', 'Firmware and backup')}</summary>
          <p>{say(props.status.message)}</p>
          <p>
            {props.status.frameCount} {tr('帧', 'frames')} ·{' '}
            {props.status.nvramState === 'saved'
              ? tr(`已保存 ${props.status.nvramWrites} 次`, `saved ${props.status.nvramWrites}×`)
              : props.status.nvramState === 'restored'
                ? tr('已恢复设置', 'settings restored')
                : tr('出厂设置', 'factory settings')}
          </p>
          <input
            ref={(el) => {
              backup = el;
            }}
            hidden
            type="file"
            accept=".bin"
            onChange={props.onImport}
          />
          <div class="tool-row">
            <button onClick={props.onTrace}>{tr('导出操作记录', 'Export input log')}</button>
            <button onClick={props.onExport}>{tr('导出备份', 'Export backup')}</button>
            <button disabled={busy()} onClick={() => backup?.click()}>
              {tr('导入备份', 'Import backup')}
            </button>
            <button
              disabled={busy()}
              onClick={() => {
                if (
                  window.confirm(
                    tr(
                      '清除本地 NVRAM 并关机？下次开机会重新运行首次引导。',
                      'Clear the local NVRAM and power off? The next start runs the first-time setup again.',
                    ),
                  )
                )
                  props.onReset();
              }}
            >
              {tr('重置 NVRAM', 'Reset NVRAM')}
            </button>
          </div>
        </details>
      </section>
    </>
  );
}
