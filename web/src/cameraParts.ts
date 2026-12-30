import type { Copy } from './i18n';

export type ViewId = 'front' | 'rear' | 'top' | 'side' | 'bottom';
export type PartCategory = 'Front' | 'Top' | 'Rear' | 'Sides & Bottom' | 'Lenses' | 'Accessories';

interface CameraPartSpec {
  id: string;
  category: PartCategory;
  name: string;
  cnName: string;
  material: Copy;
  description: Copy;
  defaultView: ViewId;
}

export const CAMERA_PARTS: CameraPartSpec[] = [
  {
    id: 'e-mount',
    category: 'Front',
    name: 'Lens Mount (E-mount)',
    cnName: 'E 卡口不锈钢法兰',
    material: [
      '高强度不锈钢 + 阳极氧化索尼橙环',
      'High-strength stainless steel with an anodized orange ring',
    ],
    description: [
      '18 mm 法兰距，三爪不锈钢卡口，搭配标志性阳极氧化索尼 α 橙环、四颗沉头紧固螺钉与 10 针镀金镜头通信触点。',
      'A three-lug stainless steel mount with an 18 mm flange distance, the orange α ring, four countersunk screws and ten gold-plated lens contacts.',
    ],
    defaultView: 'front',
  },
  {
    id: 'sensor',
    category: 'Front',
    name: '33MP Exmor R Sensor',
    cnName: '33MP 全画幅背照式传感器',
    material: [
      '35.9 × 23.9 mm 背照式 CMOS + 光学低通滤镜',
      '35.9 × 23.9 mm back-illuminated CMOS with optical low-pass filter',
    ],
    description: [
      '3300 万像素全画幅 Exmor R CMOS 传感器，配合 BIONZ XR 处理器与 7 级 5 轴机身防抖。卸下镜头即可直视传感器。',
      'A 33-megapixel full-frame Exmor R CMOS sensor with the BIONZ XR processor and 7-stop, 5-axis stabilization. Detach the lens to see it.',
    ],
    defaultView: 'front',
  },
  {
    id: 'grip',
    category: 'Front',
    name: 'Grip & Front Dial',
    cnName: '人体工学手柄与前拨轮',
    material: ['荔枝纹防滑饰皮 + 铝合金快门', 'Textured grip covering with an aluminum shutter button'],
    description: [
      '在 3D 视图中拖动手柄前端的滚花拨轮调节光圈。可用范围随镜头变化。',
      'Drag the knurled dial at the front of the grip to change the aperture. The range depends on the lens.',
    ],
    defaultView: 'front',
  },
  {
    id: 'lens-release',
    category: 'Front',
    name: 'Lens Release Button',
    cnName: '镜头释放按钮',
    material: ['阳极氧化铝合金微动按键', 'Anodized aluminum button'],
    description: [
      '按住释放按钮，旋转镜头至止点，再从卡口向前取下镜头。',
      'Hold the release button, turn the lens to its stop, then pull it forward off the mount.',
    ],
    defaultView: 'front',
  },
  {
    id: 'shutter',
    category: 'Top',
    name: 'Shutter Button',
    cnName: '快门释放键与同轴电源开关',
    material: ['CNC 精加工铝合金', 'CNC-machined aluminum'],
    description: [
      '外圈是电源拨杆。开机后短按拍摄，按住约 0.36 秒半按对焦，直接松开取消，向下拖动全按拍摄。',
      'The outer ring is the power switch. When the camera is on, tap to shoot. Hold for about 0.36 seconds to half-press and focus, then release to cancel or drag down to shoot.',
    ],
    defaultView: 'top',
  },
  {
    id: 'power-switch',
    category: 'Top',
    name: 'ON/OFF Switch',
    cnName: '电源拨杆',
    material: ['同轴旋转开关', 'Coaxial rotary switch'],
    description: [
      '沿快门外圈将拨杆拖到 ON 或 OFF，松手切换电源。也可以轻点拨杆切换。',
      'Drag the lever around the shutter button to ON or OFF and release it. You can also tap the lever.',
    ],
    defaultView: 'top',
  },
  {
    id: 'mode-dial',
    category: 'Top',
    name: 'Mode Dial',
    cnName: '上层曝光模式拨盘',
    material: ['CNC 菱形滚花铝合金', 'CNC diamond-knurled aluminum'],
    description: [
      '拖动上层拨盘，在 AUTO、P、A、S、M 及 1、2、3 记忆档间切换。',
      'Drag the upper dial to choose AUTO, P, A, S, M or the memory positions 1, 2 and 3.',
    ],
    defaultView: 'top',
  },
  {
    id: 'drive-dial',
    category: 'Top',
    name: 'Still / Movie / S&Q',
    cnName: '下层拍摄模式拨杆',
    material: ['三挡定位', 'Three positions'],
    description: [
      '拖动上层拨盘旁的短柄，在照片、视频与慢动作／快动作之间切换。开机取景后，拨杆会切换固件拍摄模式。',
      'Drag the short lever beside the upper dial to choose photo, movie or slow and quick motion. In live view, the lever changes the shooting mode in the firmware.',
    ],
    defaultView: 'top',
  },
  {
    id: 'exp-dial',
    category: 'Top',
    name: 'Exposure Comp. Dial',
    cnName: '曝光补偿 / 自定义拨盘',
    material: ['菱形滚花金属拨盘', 'Diamond-knurled metal dial'],
    description: [
      '拖动或滚动拨盘调节曝光补偿。步长由固件菜单中的「曝光级」决定，可选 1/3 或 1/2 EV。',
      'Drag or scroll the dial to adjust exposure compensation. The exposure step setting in the firmware menu selects 1/3 or 1/2 EV.',
    ],
    defaultView: 'top',
  },
  {
    id: 'rec-btn',
    category: 'Top',
    name: 'MOVIE (REC) Button',
    cnName: '独立视频录制键',
    material: ['阳极氧化红环按键', 'Button with an anodized red ring'],
    description: [
      '按 REC 开始或停止浏览器模拟录像，单段最长 60 秒。视频保存在虚拟卡中。',
      'Press REC to start or stop a simulated recording in the browser, up to 60 seconds per clip. Videos are saved to the virtual card.',
    ],
    defaultView: 'top',
  },
  {
    id: 'mi-shoe',
    category: 'Top',
    name: 'Multi Interface Shoe',
    cnName: '多接口热靴',
    material: ['金属导轨与电气触点', 'Metal rails and electrical contacts'],
    description: [
      '取下热靴盖后，可以看到两侧导轨和前端的一排触点。闪光灯或兼容麦克风沿导轨从机背向前滑入。',
      'Remove the shoe cap to see the rails and the row of contacts at the front. A flash or compatible microphone slides in from the rear.',
    ],
    defaultView: 'top',
  },
  {
    id: 'mic',
    category: 'Top',
    name: 'Built-in Microphone',
    cnName: '内置立体声麦克风阵列',
    material: ['双通道收音孔与防护网', 'Two microphone ports with protective mesh'],
    description: [
      '从正面看，卡口上方左右各有一个收音孔。录制视频时，注意别让手指或配件挡住它们。',
      'There is one port on each side above the mount. Keep fingers and accessories clear of them when recording video.',
    ],
    defaultView: 'front',
  },
  {
    id: 'evf',
    category: 'Rear',
    name: 'Viewfinder / Eye Sensor',
    cnName: '角置 XGA OLED 取景器',
    material: ['236 万点 OLED + 亲肤橡胶眼罩', '2.36M-dot OLED with a soft rubber eyecup'],
    description: [
      '点击目镜或右侧感应窗模拟靠近眼睛。开机时目镜同步彩色画面，关机时显示校准图。后屏始终保持彩色。',
      'Click the eyepiece or the sensor window on its right to look through the finder. It shows the live picture when the camera is on and a test chart when it is off. The rear screen always stays in color.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'diopter',
    category: 'Rear',
    name: 'Diopter Dial',
    cnName: '屈光度调节轮',
    material: ['滚花旋钮', 'Knurled knob'],
    description: [
      '拖动调节轮，观察校准图或目镜实时画面。演示以零位最清晰，调节只影响目镜，不改变照片和后屏。',
      'Drag the wheel and watch the test chart or live picture in the finder. Zero is sharpest in this demo. It changes only the finder, not your photos or the rear screen.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'lcd',
    category: 'Rear',
    name: '3.0" Vari-Angle LCD',
    cnName: '3.0" 侧翻全向实时 LCD',
    material: ['双轴铰链 + 抗反射钢化玻璃', 'Dual-axis hinge with anti-reflective tempered glass'],
    description: [
      '横向拖动铰链或边框可开合屏幕，纵向拖动可翻转。侧开至 90° 后才能旋转，点击屏幕画面仍可触控对焦。',
      'Drag the hinge or frame sideways to open or close the screen, and vertically to rotate it. It rotates only when opened to at least 90°. Tapping the picture still focuses.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'menu-btn',
    category: 'Rear',
    name: 'MENU Button',
    cnName: 'MENU 主菜单键',
    material: ['触觉微动按键', 'Tactile button'],
    description: [
      '呼出或返回 Sony 新一代 7 分类竖排主菜单（可直接点击线稿上的 MENU 键操控真机固件）。',
      "Opens or leaves Sony's main menu with its seven vertical categories. Click MENU on the model to control the real firmware.",
    ],
    defaultView: 'rear',
  },
  {
    id: 'control-wheel',
    category: 'Rear',
    name: 'Control Wheel & OK',
    cnName: '四向控制轮与确认键',
    material: ['滚花旋转拨盘 + 四向微动', 'Knurled dial with four-way buttons'],
    description: [
      '点击上、下、左、右或中央确认键操控菜单。拖动外圈可在菜单中移动选项、取景时调节 ISO、回放时切换照片。',
      'Click up, down, left, right or the center button to use the menus. Drag the outer ring to move through a menu, adjust ISO in live view or change photos in playback.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'af-on',
    category: 'Rear',
    name: 'AF-ON Button',
    cnName: '自动对焦启动键',
    material: ['微动按键', 'Button'],
    description: [
      '拍摄时按 AF-ON 启动对焦。回放 JPEG 时按下可放大照片，转动控制轮缩放，方向键移动，中央键退出放大。',
      'Press AF-ON to focus when shooting. When viewing a JPEG, it enlarges the photo. Turn the control wheel to zoom, use the arrow keys to pan and press the center button to exit.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'c1',
    category: 'Rear',
    name: 'C1 Button',
    cnName: '自定义按键 1',
    material: ['微动按键', 'Button'],
    description: [
      '向固件发送 C1 自定义按键，功能取决于固件设置和当前页面。',
      'Sends the C1 custom key to the firmware. Its function depends on the firmware settings and the current screen.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'rear-fn',
    category: 'Rear',
    name: 'Fn Button',
    cnName: '功能键',
    material: ['防误触微动按键', 'Recessed button'],
    description: [
      '取景时按 Fn 打开固件的功能菜单。用方向键选择项目，按中央键确认，按 MENU 返回。照片和视频模式各有一套菜单。',
      'Press Fn in live view to open the function menu. Use the arrow keys to select, the center button to confirm and MENU to go back. Photo and movie modes have separate menus.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'playback',
    category: 'Rear',
    name: 'Playback Button',
    cnName: '回放键',
    material: ['微动按键', 'Button'],
    description: [
      '按 ▶ 查看最近的照片。回放 JPEG 时按下方向键进入九宫格，转动控制轮或按方向键选择，按中央键查看。再按 ▶ 返回取景。',
      'Press ▶ to see the latest photo. When viewing a JPEG, press down for the grid, select with the control wheel or arrow keys and press the center button to open. Press ▶ again for live view.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'c2',
    category: 'Rear',
    name: 'C2 / Delete Button',
    cnName: '自定义键 2',
    material: ['微动按键', 'Button'],
    description: [
      '拍摄和菜单中发送 C2 指令。回放 JPEG 时按 C2 打开删除确认框。批量删除请进入 MENU → 播放 → 删除 → 删除 → 多个影像。中央键勾选或取消，按 MENU 核对数量。',
      'Sends C2 when shooting and in menus. When viewing a JPEG, C2 asks whether to delete it. To delete several, use the multiple images option under Delete in the playback menu. Tick photos with the center button and press MENU to review the count.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'io-ports',
    category: 'Sides & Bottom',
    name: 'USB-C & Microphone',
    cnName: 'USB-C 与麦克风插孔',
    material: ['防尘防滴密封胶盖', 'Dust and moisture resistant cover'],
    description: [
      '打开上盖，点击圆形麦克风插孔或 USB-C 接口连接模拟线缆。再次点击插头拔出。',
      'Open the upper cover and click the round microphone jack or the USB-C port to plug in a simulated cable. Click the plug again to remove it.',
    ],
    defaultView: 'side',
  },
  {
    id: 'sd-card',
    category: 'Sides & Bottom',
    name: 'SD Card Slot',
    cnName: '存储卡槽',
    material: 'UHS-II SD',
    description: [
      '打开中间仓盖，点击卡边弹出存储卡，再次点击推回。长按弹出的卡可取出，关盖后仍为无卡状态。点击空卡槽可放回，原有文件保留。',
      'Open the middle cover and click the edge of the card to eject it, or click again to push it in. Hold an ejected card to remove it. The camera then has no card, even with the cover closed. Click the empty slot to put it back. Your files are kept.',
    ],
    defaultView: 'side',
  },
  {
    id: 'hdmi',
    category: 'Sides & Bottom',
    name: 'HDMI & Headphones',
    cnName: 'Micro HDMI 与耳机插孔',
    material: 'HDMI Type D / 3.5 mm',
    description: [
      '下盖内是视频输出端子与耳机插孔。点击端子演示插接，点击线缆拔出。',
      'The lower cover hides the video output and the headphone jack. Click a port to plug in a cable and click the cable to remove it.',
    ],
    defaultView: 'side',
  },
  {
    id: 'rear-dial',
    category: 'Rear',
    name: 'Rear Dial',
    cnName: '后拨轮',
    material: ['滚花拨轮', 'Knurled dial'],
    description: [
      '在 S、M 档调节快门，A 档调节光圈，P 档联动光圈和快门。菜单中转动可移动选项。',
      'Adjusts the shutter speed in S and M, the aperture in A, and both together in P. In menus, turn it to move through the options.',
    ],
    defaultView: 'rear',
  },
  {
    id: 'battery-base',
    category: 'Sides & Bottom',
    name: 'Battery & Tripod Socket',
    cnName: 'NP-FZ100 电池仓与三脚架螺口',
    material: ['不锈钢 1/4"-20 螺口 + 锁扣仓盖', 'Stainless steel 1/4"-20 thread with a latched cover'],
    description: [
      '点击锁扣开盖，点击电池弹出或推回。弹出后选择「取出电池」可查看仓内触点。电池弹出时模拟器关机，装回后可重新开机。',
      'Click the latch to open the cover, then click the battery to eject it or push it in. After ejecting it, choose “Remove battery” to see the contacts inside. Ejecting the battery turns the camera off. Put it back to power on again.',
    ],
    defaultView: 'bottom',
  },
  {
    id: 'fe40g',
    category: 'Lenses',
    name: 'FE 40mm F2.5 G',
    cnName: 'Sony FE 40mm F2.5 G 紧凑定焦',
    material: [
      'CNC 阳极氧化铝合金 + 3 片非球面镜片',
      'CNC-machined anodized aluminum with three aspherical elements',
    ],
    description: [
      '专为 α7C 系列打造的紧凑型全画幅 G 镜头（仅 173g），带实体光圈环（F2.5–F22/A）、无级对焦环、AF/MF 开关与紧凑遮光罩。',
      'A compact full-frame G lens for the α7C series that weighs only 173 g. It has an aperture ring (F2.5–F22/A), a smooth focus ring, an AF/MF switch and a small hood.',
    ],
    defaultView: 'side',
  },
  {
    id: 'body-cap',
    category: 'Accessories',
    name: 'Body Cap',
    cnName: 'E 卡口机身盖',
    material: 'ALC-B1EM',
    description: [
      '卸下镜头后，用机身盖保护卡口。对齐标记后旋转锁定，点击盖面可反向旋转取下。选择镜头会先取下机身盖。',
      'Protects the mount when no lens is attached. Align the marks and twist to lock. Click the cap to twist it off. Choosing a lens removes the cap first.',
    ],
    defaultView: 'front',
  },
  {
    id: 'shoe-cap',
    category: 'Accessories',
    name: 'Shoe Cap',
    cnName: '多接口热靴盖 (FA-SHC1M)',
    material: ['哑光工程塑料', 'Matte engineering plastic'],
    description: [
      '在不安装闪光灯或数字音频麦克风时保护 Multi Interface 多接口热靴的 21 针数字触点，在 3D 视图中沿导轨向机背拖出，反向推回即可装好。',
      'Protects the 21 digital contacts of the Multi Interface Shoe when no flash or digital microphone is attached. Slide it out towards the rear, or push it back to refit.',
    ],
    defaultView: 'top',
  },
];
