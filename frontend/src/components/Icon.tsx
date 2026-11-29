const iconPaths = {
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0",
  moon: "M20.9 13.3A9 9 0 0 1 10.7 3.1a9 9 0 1 0 10.2 10.2z",
  sun: "M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0",

  wallet: "M4 6h14a2 2 0 0 1 2 2v11H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2l11-2v3m4 5h-5a2 2 0 0 0 0 4h5m-5-2h.01",
  clock: "M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  chart: "M4 4v16h16M9 16v-4m5 4V8m5 8V5",
  card: "M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm0 2h18M7 14h3",
  layers: "m12 3 9 5-9 5-9-5zm-9 9 9 5 9-5m-18 4 9 5 9-5",
  refresh: "M20 7v5h-5m5 0a8 8 0 1 0-2.3 5.7",
  back: "M19 12H5m7 7-7-7 7-7",
  camera: "M4 7h4l2-3h4l2 3h4a1 1 0 0 1 1 1v11H3V8a1 1 0 0 1 1-1zm12 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  upload: "M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4",
  download: "M12 4v12m-4-4 4 4 4-4M4 17v3h16v-3",
  trash: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  mail: "M3 5h18v14H3zm0 1 9 7 9-7",
  phone: "M6 3h4l1 5-3 2a12 12 0 0 0 6 6l2-3 5 1v4a2 2 0 0 1-2 2C10 20 4 14 4 5a2 2 0 0 1 2-2z",
  pin: "M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  check: "m5 12 4 4L19 6",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5z",
  file: "M6 3h8l4 4v14H6zm8 0v5h4M9 12h6m-6 4h6",
  wave: "M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4",
  home: "m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  panel: "M3 4h18v16H3zm0 5h18M9 9v11",
  history: "M3 12a9 9 0 1 1 3 6.7M3 7v5h5m4-5v5l3 2",
  eye: "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  play: "m8 5 12 7-12 7z",
  pause: "M9 5v14m6-14v14",
  volume: "M3 9v6h4l5 4V5L7 9zm13 0a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10",
  mute: "M3 9v6h4l5 4V5L7 9zm13 1 4 4m0-4-4 4",
  edit: "m15 5 4 4M4 20l4-1L20 7l-4-4L4 15z",
  exportFile: "M13 3H6v18h12v-5m-5-13v5h5m-5-5 5 5m-5 5h8m-3-3 3 3-3 3",
  headphones: "M3 14v-2a9 9 0 0 1 18 0v2M3 13h4v7H5a2 2 0 0 1-2-2zm18 0h-4v7h2a2 2 0 0 0 2-2z",
  alert: "M12 9v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  calendar: "M4 6h16v15H4zm0 4h16M8 3v5m8-5v5",
  folder: "M3 6h7l2 2h9v12H3z",
  tag: "M3 4h8l10 10-7 7L3 10zm4 4h.01",
  copy: "M8 8h12v12H8zM16 8V4H4v12h4",
  plus: "M12 5v14M5 12h14",
  restore: "M3 10a9 9 0 1 1 1 7M3 5v5h5m4 0v5m-2-2 2 2 2-2",
  compare: "M6 3h12v18H6zm6 0v18M3 8h6m6 8h6",
  binClear: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 11l4 5m0-5-4 5",
  profile: "M4 5h16v14H4zm9 5h4m-4 4h4m-7-3a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0m-4 5a2.5 2.5 0 0 1 5 0",
  userPlus: "M16 17h6m-3-3v6M3 21v-2a4 4 0 0 1 4-4h5m2-7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  key: "M15 13a5 5 0 1 0-4-4l-7 7v4h4v-3h3v-3zm2-5h.01",
  login: "M14 3h6v18h-6M3 12h12m-4-4 4 4-4 4",
  chevron: "m6 9 6 6 6-6",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m12-13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  logout: "M10 3H5v18h5m3-9h8m-4-4 4 4-4 4",
  language: "M2 5h12M8 2v3m3 0c0 6-4 10-8 12m2-8c1 3 3 5 6 7m2 5 4-10 4 10m-6-4h4",
  menu: "M4 6h16M4 12h16M4 18h16",
  close: "m6 6 12 12M18 6 6 18",
};

export type IconName = keyof typeof iconPaths;

export default function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg aria-hidden="true" className="shrink-0" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={iconPaths[name]} />
    </svg>
  );
}
