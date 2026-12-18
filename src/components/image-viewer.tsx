import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export type ViewerImage = { url: string; label: string };

type Props = {
  images: ViewerImage[];
  initialIndex?: number;
  title?: string;
  onClose: () => void;
};

// 평면도·조감도를 전체 화면으로 본다. 옆으로 넘기고, 아이폰은 두 손가락으로 확대할 수 있다.
export function ImageViewer({ images, initialIndex = 0, title, onClose }: Props) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [index, setIndex] = useState(initialIndex);
  const current = images[index];

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.screen}>
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          contentOffset={{ x: initialIndex * width, y: 0 }}
          onMomentumScrollEnd={(event) => setIndex(Math.round(event.nativeEvent.contentOffset.x / width))}
        >
          {images.map((image) => (
            <ScrollView key={image.url} style={{ width, height }} contentContainerStyle={styles.zoomContent} maximumZoomScale={4} minimumZoomScale={1} bouncesZoom centerContent showsHorizontalScrollIndicator={false} showsVerticalScrollIndicator={false}>
              <Image source={{ uri: image.url }} style={{ width, height: height * 0.8 }} contentFit="contain" transition={150} />
            </ScrollView>
          ))}
        </ScrollView>
        <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
          <View style={styles.titleBox}>
            <Text style={styles.title} numberOfLines={1}>{title ?? current?.label}</Text>
            {images.length > 1 && <Text style={styles.counter}>{current?.label}  {index + 1}/{images.length}</Text>}
          </View>
          <Pressable onPress={onClose} hitSlop={12} style={styles.close}><Text style={styles.closeText}>×</Text></Pressable>
        </View>
        <Text style={[styles.note, { paddingBottom: insets.bottom + 12 }]}>LH 청약플러스 부동산맵 이미지예요. 실제와 다를 수 있어요.</Text>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0e1512' },
  zoomContent: { flexGrow: 1, alignItems: 'center', justifyContent: 'center' },
  top: { position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 18, gap: 12 },
  titleBox: { flex: 1 },
  title: { color: '#fff', fontSize: 16, fontWeight: '800' },
  counter: { color: '#b9c9c1', fontSize: 12, marginTop: 3 },
  close: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#fff', fontSize: 24, lineHeight: 26 },
  note: { position: 'absolute', left: 0, right: 0, bottom: 0, textAlign: 'center', color: '#8fa39a', fontSize: 11 },
});
