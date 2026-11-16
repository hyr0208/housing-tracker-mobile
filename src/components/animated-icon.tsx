import { Image } from 'expo-image';
import * as SplashScreen from 'expo-splash-screen';
import { useRef, useState } from 'react';
import { Animated as RNAnimated, Dimensions, Easing as RNEasing, StyleSheet, View } from 'react-native';
import Animated, { Easing, Keyframe } from 'react-native-reanimated';

const INITIAL_SCALE_FACTOR = Dimensions.get('screen').height / 90;
const DURATION = 600;

// 시작 화면. iOS는 네이티브 스플래시(app.json의 expo-splash-screen 설정)와 똑같은 화면을 이어 받는다.
// 안드로이드 12+ 시스템 스플래시는 아이콘 자리만 있어 글자가 잘리므로 민트 배경만 띄우고, 이 화면이 바로 이어 보여준다.
// 바로 사라지지 않게 잠깐 더 보여준 뒤 서서히 사라지고, 그동안 홈은 뒤에서 데이터를 불러온다.
const SPLASH_HOLD_MS = 1000;

export function AnimatedSplashOverlay() {
  const [visible, setVisible] = useState(true);
  const overlay = useRef(new RNAnimated.Value(1)).current;

  const start = () => {
    SplashScreen.hideAsync().finally(() => {
      RNAnimated.sequence([
        RNAnimated.delay(SPLASH_HOLD_MS),
        RNAnimated.timing(overlay, { toValue: 0, duration: 380, easing: RNEasing.inOut(RNEasing.quad), useNativeDriver: true }),
      ]).start(() => setVisible(false));
    });
  };

  if (!visible) return null;

  return (
    <RNAnimated.View onLayout={start} pointerEvents="none" style={[styles.splashOverlay, { opacity: overlay }]}>
      <Image style={styles.splashImage} source={require('@/assets/images/splash-intro.png')} />
    </RNAnimated.View>
  );
}

const keyframe = new Keyframe({
  0: {
    transform: [{ scale: INITIAL_SCALE_FACTOR }],
  },
  100: {
    transform: [{ scale: 1 }],
    easing: Easing.elastic(0.7),
  },
});

const logoKeyframe = new Keyframe({
  0: {
    transform: [{ scale: 1.3 }],
    opacity: 0,
  },
  40: {
    transform: [{ scale: 1.3 }],
    opacity: 0,
    easing: Easing.elastic(0.7),
  },
  100: {
    opacity: 1,
    transform: [{ scale: 1 }],
    easing: Easing.elastic(0.7),
  },
});

const glowKeyframe = new Keyframe({
  0: {
    transform: [{ rotateZ: '0deg' }],
  },
  100: {
    transform: [{ rotateZ: '7200deg' }],
  },
});

export function AnimatedIcon() {
  return (
    <View style={styles.iconContainer}>
      <Animated.View entering={glowKeyframe.duration(60 * 1000 * 4)} style={styles.glow}>
        <Image style={styles.glow} source={require('@/assets/images/logo-glow.png')} />
      </Animated.View>

      <Animated.View entering={keyframe.duration(DURATION)} style={styles.background} />
      <Animated.View style={styles.imageContainer} entering={logoKeyframe.duration(DURATION)}>
        <Image style={styles.image} source={require('@/assets/images/expo-logo.png')} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  imageContainer: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  glow: {
    width: 201,
    height: 201,
    position: 'absolute',
  },
  iconContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    width: 128,
    height: 128,
    zIndex: 100,
  },
  image: {
    width: 76,
    height: 71,
  },
  background: {
    borderRadius: 40,
    experimental_backgroundImage: `linear-gradient(180deg, #3C9FFE, #0274DF)`,
    width: 128,
    height: 128,
    position: 'absolute',
  },
  splashImage: {
    width: 320,
    height: 320,
  },
  splashOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#E1F2EA',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
});
