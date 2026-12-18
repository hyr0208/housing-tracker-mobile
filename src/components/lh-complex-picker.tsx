import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { searchLhComplexOptions, type LhComplexOption } from '@/services/lh-vacancy';

type Props = {
  initialKeyword: string;
  brtcCode?: string;
  picked?: { id: string; name: string };
  onPick: (option: LhComplexOption) => void;
  onReset: () => void;
};

// 마이홈과 LH 부동산맵이 단지 이름을 다르게 적어서(예: 소사벌휴먼시아2단지 ↔ 평택소사벌 A-2블록) 자동으로 못 찾을 때,
// 사용자가 LH 단지를 직접 검색해 고르게 한다.
export function LhComplexPicker({ initialKeyword, brtcCode, picked, onPick, onReset }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [keyword, setKeyword] = useState(initialKeyword);
  const [results, setResults] = useState<LhComplexOption[]>();
  const [isSearching, setIsSearching] = useState(false);
  const [error, setError] = useState<string>();

  const search = async () => {
    const value = keyword.trim();
    if (!value) return;
    setIsSearching(true);
    setError(undefined);
    try {
      setResults(await searchLhComplexOptions(value, brtcCode));
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'LH 단지를 찾지 못했어요.');
    } finally {
      setIsSearching(false);
    }
  };

  if (!isOpen) {
    return (
      <View style={styles.row}>
        <Pressable onPress={() => setIsOpen(true)} hitSlop={8}><Text style={styles.link}>{picked ? '공가현황 단지 다시 고르기 ›' : '다른 단지가 나오거나 안 나오면 직접 고르기 ›'}</Text></Pressable>
        {picked && <Pressable onPress={onReset} hitSlop={8}><Text style={styles.reset}>자동으로 찾기</Text></Pressable>}
      </View>
    );
  }

  return (
    <View style={styles.panel}>
      <Text style={styles.title}>LH 부동산맵 단지 고르기</Text>
      <Text style={styles.hint}>LH 청약플러스 부동산맵에 나오는 이름 일부로 검색해요. 예: 소사벌, 가경</Text>
      <View style={styles.searchRow}>
        <TextInput value={keyword} onChangeText={setKeyword} onSubmitEditing={() => void search()} returnKeyType="search" placeholder="단지명 일부" placeholderTextColor="#a9b4ae" style={styles.input} />
        <Pressable style={styles.searchButton} onPress={() => void search()} disabled={isSearching}>
          {isSearching ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.searchText}>검색</Text>}
        </Pressable>
      </View>
      {error && <Text style={styles.error}>{error}</Text>}
      {results && results.length === 0 && <Text style={styles.hint}>검색 결과가 없어요. 이름을 더 짧게 넣어 보세요.</Text>}
      {results?.map((option) => (
        <Pressable key={option.id} style={styles.result} onPress={() => { onPick(option); setIsOpen(false); setResults(undefined); }}>
          <Text style={styles.resultName}>{option.name}</Text>
          <Text style={styles.resultMeta}>{[option.supplyType, option.district].filter(Boolean).join(' · ')}</Text>
        </Pressable>
      ))}
      <Pressable onPress={() => setIsOpen(false)} hitSlop={8}><Text style={styles.close}>닫기</Text></Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 10 },
  link: { color: '#3f8a72', fontSize: 13, fontWeight: '800' },
  reset: { color: '#8f9e96', fontSize: 12, fontWeight: '700' },
  panel: { marginTop: 12, padding: 14, borderRadius: 14, backgroundColor: '#f3f8f5', gap: 8 },
  title: { color: '#29483d', fontSize: 15, fontWeight: '800' },
  hint: { color: '#7b8f85', fontSize: 12, lineHeight: 18 },
  searchRow: { flexDirection: 'row', gap: 8 },
  input: { flex: 1, height: 42, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e1ebe5', borderRadius: 10, paddingHorizontal: 12, color: '#52635b', fontSize: 14 },
  searchButton: { width: 64, height: 42, borderRadius: 10, backgroundColor: '#327e67', alignItems: 'center', justifyContent: 'center' },
  searchText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  error: { color: '#c0533c', fontSize: 12 },
  result: { backgroundColor: '#fff', borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, borderWidth: 1, borderColor: '#e6efe9' },
  resultName: { color: '#29483d', fontSize: 14, fontWeight: '800' },
  resultMeta: { color: '#7b8f85', fontSize: 12, marginTop: 2 },
  close: { color: '#8f9e96', fontSize: 12, fontWeight: '700', textAlign: 'center', marginTop: 4 },
});
