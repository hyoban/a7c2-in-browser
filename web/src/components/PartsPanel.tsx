import { Show, createMemo, type JSX } from 'solid-js';
import { OPTICAL_GROUPS } from '../lensGeometry';
import { DRIVE_POSITIONS, LCD_PRESETS, type LcdPose, type BodyControls } from '../cameraControls';
import { BAYS, isBay, type Bay, type BayState } from '../compartments';
import type { LensSpec, LensControls, OpticalState } from '../cameraTelemetry';
import { CAMERA_PARTS } from '../cameraParts';
import { say, tr } from '../i18n';
import { CloseIcon } from './Icons';

interface PartsPanelProps {
  children?: JSX.Element;
  optics: OpticalState;
  lensControls: LensControls;
  onStepAperture: (steps: number) => void;
  onInspectLens: (part: 'iris' | 'glass' | 'click-switch' | 'rear-mount' | 'fe40g') => void;
  inspectingGlass: boolean;
  inspectingRear: boolean;
  bodyControls: BodyControls;
  bays: BayState;
  onBay: (bay: Bay, item?: string) => void;
  lens: LensSpec;
  selectedPart: string;
  shoeCapRemoved: boolean;
  capped: boolean;
  onToggleCap: () => void;
  lensAttached: boolean;
  onClose: () => void;
  onToggleShoeCap: () => void;
  onToggleLens: () => void;
  lcdPose: LcdPose;
  onLcdPose: (pose: LcdPose) => void;
}

export function PartsPanel(props: PartsPanelProps) {
  const groups = createMemo(() => OPTICAL_GROUPS[props.lens.id]);
  const elements = () => groups().reduce((n, group) => n + group.length - 2, 0);
  const activePart = createMemo(
    () => CAMERA_PARTS.find((p) => p.id === props.selectedPart) ?? CAMERA_PARTS[0],
  );
  const alternateLens = createMemo(() => props.selectedPart === 'fe40g' && props.lens.id !== 'fe40g');

  return (
    <article class="part-detail">
      <header class="card-header">
        <h2>{activePart().id === 'fe40g' ? props.lens.name : activePart().name}</h2>
        <button
          class="card-close"
          onClick={props.onClose}
          aria-label={tr(tr('关闭详情', 'Close details'), 'Close details')}
        >
          <CloseIcon />
        </button>
      </header>
      <div class="detail-sub">
        {alternateLens()
          ? `Φ${props.lens.barrelDiameterMm} × ${props.lens.barrelLengthMm} mm · Sony E-mount`
          : tr(activePart().cnName + ' · ', '') + say(activePart().material)}
      </div>
      <p class="detail-desc">
        {alternateLens()
          ? props.lens.suppliedHood
            ? tr(
                `随附 ${props.lens.suppliedHood} 花瓣式遮光罩。长按罩身切换正装与反装，轻点取下，点击前端卡口装回。拖动镜身各环或标注调节镜头。`,
                `Comes with the ${props.lens.suppliedHood} petal hood. Hold the hood to reverse it, tap to remove it and click the front mount to refit it. Drag the rings or their labels to adjust the lens.`,
              )
            : props.lens.focalMinMm !== props.lens.focalMaxMm
              ? tr(
                  '拖动光圈环、变焦环和对焦环，或左右拖动对应标注。点击镜身侧面的 AF/MF 开关切换对焦模式。',
                  'Drag the aperture, zoom and focus rings, or drag their labels sideways. Click the AF/MF switch on the barrel to change the focus mode.',
                )
              : tr(
                  '50 mm 大光圈定焦镜头，镜筒前部为宽对焦环，靠近卡口处为光圈环。',
                  'A fast 50 mm prime with a wide focus ring at the front of the barrel and an aperture ring near the mount.',
                )
          : say(activePart().description)}
      </p>

      {props.selectedPart === 'fe40g' && props.inspectingGlass && (
        <p class="detail-sub">
          {tr(
            `${groups().length} 组 ${elements()} 片 · 曲率、位置与行程为示意。`,
            `${elements()} elements in ${groups().length} groups · Curvature, position and travel are illustrative.`,
          )}
        </p>
      )}
      {props.selectedPart === 'sensor' && !props.lensAttached && !props.capped && (
        <p class="detail-sub">
          {tr(
            '后帘与防抖演示放大了动作，不会拍照。',
            'The curtain and stabilization demos exaggerate the motion and do not take a photo.',
          )}
        </p>
      )}
      {(isBay(props.selectedPart) ||
        [
          'fe40g',
          'lcd',
          'drive-dial',
          'evf',
          'diopter',
          'shoe-cap',
          'mi-shoe',
          'body-cap',
          'e-mount',
          'sensor',
        ].includes(props.selectedPart)) && (
        <div class="manual-controls">
          {props.selectedPart === 'fe40g' && (props.lensAttached || props.inspectingRear) && (
            <div class="lens-settings">
              <div class="lens-stop">
                <button
                  aria-label={tr(tr('开大光圈', 'Open the aperture'), 'Open the aperture')}
                  disabled={(props.lensControls.ringAperture ?? Infinity) <= props.lens.apertureMinX100}
                  onClick={() => props.onStepAperture(-1)}
                >
                  −
                </button>
                <button
                  class="iris-mode"
                  aria-label={tr(tr('光圈环 A 档', 'Aperture ring A position'), 'Aperture ring A position')}
                  aria-pressed={props.lensControls.ringAperture === null}
                  onClick={props.lensControls.toggleAutoIris}
                >
                  A
                </button>
                <output>F{(props.lensControls.ringAperture ?? props.optics.apertureX100) / 100}</output>
                <button
                  aria-label={tr(tr('收小光圈', 'Close the aperture'), 'Close the aperture')}
                  disabled={props.lensControls.ringAperture === null}
                  onClick={() => props.onStepAperture(1)}
                >
                  ＋
                </button>
              </div>
              {props.lens.focalMaxMm > props.lens.focalMinMm && (
                <label>
                  {tr('变焦', 'Zoom')}　{props.optics.focalMm} mm
                  <input
                    type="range"
                    min={props.lens.focalMinMm}
                    max={props.lens.focalMaxMm}
                    value={props.optics.focalMm}
                    onInput={(e) =>
                      props.lensControls.stepZoom(Number(e.target.value) - props.optics.focalMm)
                    }
                  />
                </label>
              )}
              <label>
                {tr('对焦环', 'Focus ring')}　
                {props.optics.manualFocus ? 'MF ' + props.optics.focusPosition : 'AF'}
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={props.optics.focusPosition}
                  onInput={(e) => {
                    props.lensControls.stepFocus(Number(e.currentTarget.value) - props.optics.focusPosition);
                    // Keep the ring in place when AF rejects a manual turn.
                    e.currentTarget.value = String(props.optics.focusPosition);
                  }}
                />
              </label>
              <small>
                {tr(
                  '在 MF 或 DMF 半按时转动对焦环。刻度 50 对应中央标靶。',
                  'Turn the focus ring in MF, or in DMF with the shutter half-pressed. 50 matches the center target.',
                )}
              </small>
              <div class="detail-actions">
                {props.lens.id === 'fe40g' && (
                  <button
                    aria-pressed={props.lensControls.clickStops}
                    title={tr(
                      tr(
                        '切换光圈环档位反馈并查看镜身开关',
                        'Toggle the aperture ring clicks and show the switch on the barrel',
                      ),
                      'Toggle the aperture ring clicks and show the switch on the barrel',
                    )}
                    onClick={() => {
                      props.lensControls.toggleClick();
                      if (!props.inspectingGlass && !props.inspectingRear)
                        props.onInspectLens('click-switch');
                    }}
                  >
                    CLICK{' '}
                    {props.lensControls.clickStops
                      ? tr('ON · 有级', 'ON · stepped')
                      : tr('OFF · 无级', 'OFF · smooth')}
                  </button>
                )}
                <button onClick={props.lensControls.toggleFocus}>
                  {tr('镜头切到', 'Set lens to')} {props.lensControls.mfSwitch ? 'AF' : 'MF'}
                </button>
              </div>
            </div>
          )}
          {props.selectedPart === 'lcd' && (
            <div class="lens-settings">
              <div class="detail-actions">
                {(
                  [
                    ['closed', [tr('收起', 'Closed'), 'Closed']],
                    ['side', [tr('侧翻', 'Side'), 'Side']],
                    ['selfie', [tr('自拍', 'Selfie'), 'Selfie']],
                  ] as const
                ).map(([key, name]) => {
                  const pose = LCD_PRESETS[key];
                  const active = pose.open === props.lcdPose.open && pose.swivel === props.lcdPose.swivel;
                  return (
                    <button
                      aria-pressed={active}
                      class={active ? 'primary' : ''}
                      onClick={() => props.onLcdPose(pose)}
                    >
                      {say(name)}
                    </button>
                  );
                })}
              </div>
              <label>
                {tr(tr('侧开角度', 'Opening angle'), 'Opening angle')}　{props.lcdPose.open}°
                <input
                  type="range"
                  aria-label={tr(tr('侧开角度', 'Opening angle'), 'Opening angle')}
                  min={0}
                  max={176}
                  value={props.lcdPose.open}
                  onInput={(e) => {
                    const open = Number(e.target.value);
                    props.onLcdPose({ open, swivel: open < 90 ? 0 : props.lcdPose.swivel });
                  }}
                />
              </label>
              <label>
                {tr(tr('屏幕旋转', 'Screen rotation'), 'Screen rotation')}　{props.lcdPose.swivel}°
                <input
                  type="range"
                  aria-label={tr(tr('屏幕旋转', 'Screen rotation'), 'Screen rotation')}
                  min={-90}
                  max={180}
                  value={props.lcdPose.swivel}
                  onInput={(e) =>
                    props.onLcdPose({
                      open: Math.max(90, props.lcdPose.open),
                      swivel: Number(e.target.value),
                    })
                  }
                />
              </label>
              <small>
                {tr(
                  '演示中，旋转前会先将屏幕侧开至少 90°，收起时先回正。',
                  'The demo opens the screen to at least 90° before rotating it, and straightens it before closing.',
                )}
              </small>
            </div>
          )}
          {props.selectedPart === 'diopter' && (
            <div
              class="eye-target"
              aria-label={tr(tr('目镜清晰度演示', 'Eyepiece sharpness demo'), 'Eyepiece sharpness demo')}
            >
              <div style={{ filter: `blur(${Math.abs(props.bodyControls.eye) * 0.58}px)` }}>
                <span />＋<span />
              </div>
              <output>
                {tr('相对刻度', 'Relative scale')}　{props.bodyControls.eye > 0 ? '+' : ''}
                {props.bodyControls.eye}
              </output>
            </div>
          )}
          <div class="detail-actions">
            {props.selectedPart === 'drive-dial' &&
              DRIVE_POSITIONS.map((name, index) => (
                <button
                  aria-pressed={props.bodyControls.drive === index}
                  class={props.bodyControls.drive === index ? 'primary' : ''}
                  onClick={() => props.bodyControls.changeDrive(index - props.bodyControls.drive)}
                >
                  {say(name)}
                </button>
              ))}
            {(props.selectedPart === 'evf' || props.selectedPart === 'diopter') && (
              <button
                aria-pressed={props.bodyControls.proximity}
                class={props.bodyControls.proximity ? 'primary' : ''}
                onClick={props.bodyControls.toggleFinder}
              >
                {props.bodyControls.proximity
                  ? tr('移开眼睛', 'Move eye away')
                  : tr('靠近目镜', 'Look through finder')}
              </button>
            )}
            {props.selectedPart === 'diopter' && (
              <>
                <button
                  aria-label={tr(tr('减小屈光度', 'Decrease diopter'), 'Decrease diopter')}
                  disabled={props.bodyControls.eye === -8}
                  onClick={() => props.bodyControls.changeEye(-1)}
                >
                  −
                </button>
                <button onClick={() => props.bodyControls.changeEye(-props.bodyControls.eye)}>
                  {tr('回到零位', 'Reset to zero')}
                </button>
                <button
                  aria-label={tr(tr('增大屈光度', 'Increase diopter'), 'Increase diopter')}
                  disabled={props.bodyControls.eye === 8}
                  onClick={() => props.bodyControls.changeEye(1)}
                >
                  ＋
                </button>
              </>
            )}
            <Show when={isBay(props.selectedPart) && props.selectedPart} keyed>
              {(bay) => (
                <>
                  <button onClick={() => props.onBay(bay)}>
                    {!props.bays[bay]?.open ? tr('打开仓盖', 'Open cover') : tr('合上仓盖', 'Close cover')}
                  </button>
                  {props.bays[bay]?.open &&
                    Object.entries(BAYS[bay]).map(([key, name]) => {
                      const removed =
                        (key === 'battery' || key === 'card') && props.bays[bay]?.items.includes('removed');
                      const active = props.bays[bay]?.items.includes(key);
                      if (removed)
                        return (
                          <button onClick={() => props.onBay(bay, key)}>
                            {tr('放回', 'Insert ') + say(name)}
                          </button>
                        );
                      const removable = key === 'battery' || key === 'card';
                      return (
                        <button onClick={() => props.onBay(bay, key)}>
                          {(removable
                            ? active
                              ? tr('推回', 'Push in ')
                              : tr('弹出', 'Eject ')
                            : active
                              ? tr('拔出', 'Unplug ')
                              : tr('接入', 'Plug in ')) + say(name)}
                        </button>
                      );
                    })}
                  {bay === 'sd-card' && props.bays[bay]?.items.includes('card') && (
                    <button onClick={() => props.onBay(bay, 'removed')}>
                      {tr('取出 SD 卡', 'Remove SD card')}
                    </button>
                  )}
                  {bay === 'battery-base' && props.bays[bay]?.items.includes('battery') && (
                    <button onClick={() => props.onBay(bay, 'removed')}>
                      {tr('取出电池', 'Remove battery')}
                    </button>
                  )}
                </>
              )}
            </Show>
            {(activePart().id === 'shoe-cap' || activePart().id === 'mi-shoe') && (
              <button onClick={props.onToggleShoeCap}>
                {props.shoeCapRemoved
                  ? tr('装回热靴盖', 'Refit shoe cap')
                  : tr('拆下热靴盖', 'Remove shoe cap')}
              </button>
            )}
            {['body-cap', 'e-mount', 'sensor'].includes(props.selectedPart) && (
              <button onClick={props.onToggleCap}>
                {props.capped ? tr('取下机身盖', 'Remove body cap') : tr('装上机身盖', 'Fit body cap')}
              </button>
            )}
            {(activePart().id === 'body-cap' ||
              activePart().id === 'fe40g' ||
              activePart().id === 'e-mount' ||
              activePart().id === 'sensor') && (
              <button onClick={() => props.onToggleLens()}>
                {props.lensAttached ? tr('卸下', 'Detach') : tr('装上', 'Attach')} {props.lens.name}
                {tr(' 镜头', '')}
              </button>
            )}
          </div>
        </div>
      )}
      {props.children}
    </article>
  );
}
