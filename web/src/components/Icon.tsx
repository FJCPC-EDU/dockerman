const paths = {
  dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2',
  compose: 'm12 3 9 5-9 5-9-5 9-5 M3 12l9 5 9-5 M3 16l9 5 9-5',
  container: 'M4 5h16v14H4z M8 5v14 M12 5v14 M16 5v14 M2 8h2 M20 8h2 M2 16h2 M20 16h2',
  image: 'M4 4h16v16H4z M4 15l5-5 5 5 3-3 3 3 M16 8h.01',
  volume: 'M4 6c0-4 16-4 16 0s-16 4-16 0 M4 6v12c0 4 16 4 16 0V6 M4 12c0 4 16 4 16 0',
  ports: 'M3 7h18 M17 3l4 4-4 4 M21 17H3 M7 13l-4 4 4 4',
  cleanup: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  notify: 'M4 4h16v12H8l-4 4V4 M8 8h8 M8 12h5',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  close: 'm6 6 12 12 M18 6 6 18',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M4 21v-2a8 8 0 0 1 16 0v2',
  refresh: 'M20 7v5h-5 M4 17v-5h5 M6 6a8 8 0 0 1 13 2 M18 18A8 8 0 0 1 5 16',
  logout: 'M9 4H4v16h5 M13 8l4 4-4 4 M8 12h13',
  key: 'M12 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M11 12l10 9 M17 17l3-3 M14 14l3-3',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 11v6 M12 7h.01',
  check: 'm5 12 4 4L19 6',
  copy: 'M9 9h12v12H9z M15 9V3H3v12h6',
  alert: 'm12 3 10 18H2L12 3 M12 9v5 M12 17h.01',
  arrowLeft: 'M20 12H4 M10 6l-6 6 6 6',
  chevronRight: 'm9 5 7 7-7 7',
  loader: 'M21 12a9 9 0 1 1-9-9',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  lock: 'M5 10h14v11H5z M8 10V6a4 4 0 0 1 8 0v4 M12 14v3',
  folder: 'M3 6h6l2 2h10v11H3z M3 6V4h6l2 2',
  terminal: 'M4 5h16v14H4z M8 9l3 3-3 3 M13 15h4',
  compass: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M16 8l-2.5 5.5L8 16l2.5-5.5z',
} as const

export type IconName = keyof typeof paths

export default function Icon({ name, size = 20, className = '' }: { name: IconName; size?: number; className?: string }) {
  return <svg className={`icon ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>
}
