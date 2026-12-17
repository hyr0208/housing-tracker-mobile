import { Tabs } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { loadAppData, subscribeToProfile } from '@/data/storage';

const TAB_ITEMS = [
  { name: 'index', label: '홈', icon: require('@/assets/images/tabIcons/home.png'), needsLogin: false },
  { name: 'notices', label: '공고', icon: require('@/assets/images/tabIcons/notices.png'), needsLogin: false },
  { name: 'explore', label: '내 신청', icon: require('@/assets/images/tabIcons/explore.png'), needsLogin: true },
  { name: 'checklist', label: '체크리스트', icon: require('@/assets/images/tabIcons/checklist.png'), needsLogin: true },
] as const;

type TabBarProps = {
  state: { index: number; routes: { key: string; name: string }[] };
  navigation: { emit: (event: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented: boolean }; navigate: (name: string) => void };
  isLoggedIn: boolean;
};

// 네이티브 탭은 화면이 툭 바뀌어서, 한 번 그린 화면을 살려 둔 채 서서히 바뀌는 JS 탭을 쓴다.
// 탭 바는 예전 네이티브 탭과 비슷하게 떠 있는 둥근 막대에 선택된 탭만 연한 초록 배경을 깐다.
function FloatingTabBar({ state, navigation, isLoggedIn }: TabBarProps) {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="box-none" style={[styles.barWrap, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View style={styles.bar}>
        {state.routes.map((route, index) => {
          const item = TAB_ITEMS.find((tab) => tab.name === route.name);
          if (!item || (item.needsLogin && !isLoggedIn)) return null;
          const focused = state.index === index;
          const onPress = () => {
            // 이미 보고 있는 탭을 다시 누르면 tabPress로 화면이 맨 위로 올라간다(useScrollToTop).
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
          };
          return (
            <Pressable key={route.key} onPress={onPress} style={styles.item} accessibilityRole="tab" accessibilityState={{ selected: focused }} accessibilityLabel={item.label}>
              <View style={[styles.iconPill, focused && styles.iconPillActive]}>
                <Image source={item.icon} style={[styles.icon, { tintColor: focused ? '#2f8067' : '#91a099' }]} />
              </View>
              <Text style={[styles.label, focused && styles.labelActive]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function AppTabs() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  useEffect(() => {
    loadAppData().then((data) => setIsLoggedIn(Boolean(data.profile)));
    return subscribeToProfile((profile) => setIsLoggedIn(Boolean(profile)));
  }, []);

  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...(props as unknown as Omit<TabBarProps, 'isLoggedIn'>)} isLoggedIn={isLoggedIn} />}
      screenOptions={{ headerShown: false, animation: 'fade', lazy: false, freezeOnBlur: true }}
    >
      {TAB_ITEMS.map((item) => <Tabs.Screen key={item.name} name={item.name} />)}
    </Tabs>
  );
}

const styles = StyleSheet.create({
  barWrap: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16 },
  bar: { flexDirection: 'row', backgroundColor: '#fbfdfb', borderRadius: 28, paddingVertical: 8, paddingHorizontal: 6, shadowColor: '#2f5f4f', shadowOpacity: 0.12, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 8, borderWidth: 1, borderColor: '#e6efe9' },
  item: { flex: 1, alignItems: 'center', gap: 3 },
  iconPill: { width: 56, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  iconPillActive: { backgroundColor: '#d9efe5' },
  icon: { width: 22, height: 22 },
  label: { color: '#91a099', fontSize: 11, fontWeight: '700' },
  labelActive: { color: '#2f8067' },
});
