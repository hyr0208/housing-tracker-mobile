import type { WidgetSnapshot } from './widget-snapshot';

// 웹 등 위젯이 없는 플랫폼. 확장자를 .tsx로 맞춰야 Metro가 .android.tsx·.ios.tsx를 먼저 고른다(.ts면 이 파일이 먼저 잡힌다).
export async function syncWidgets(_snapshot: WidgetSnapshot) {}
