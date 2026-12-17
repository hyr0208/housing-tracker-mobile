import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, type ComponentProps } from 'react';
import { Animated, Easing } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const AnimatedSafeAreaView = Animated.createAnimatedComponent(SafeAreaView);

// 탭 화면의 루트. 네이티브 탭은 화면이 바로 바뀌어서 딱딱해 보이므로, 탭에 들어올 때마다 살짝 떠오르며 나타나게 한다.
// Android에서 탭을 다시 누르면 맨 위로 올라가려면 ScrollView가 첫 자식이어야 해서, 감싸는 View를 더하지 않고 SafeAreaView 자체를 움직인다.
export function TabScreen({ style, ...props }: ComponentProps<typeof SafeAreaView>) {
  const progress = useRef(new Animated.Value(1)).current;

  useFocusEffect(useCallback(() => {
    progress.setValue(0);
    Animated.timing(progress, { toValue: 1, duration: 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [progress]));

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] });
  return <AnimatedSafeAreaView {...props} style={[style, { opacity: progress, transform: [{ translateY }] }]} />;
}
