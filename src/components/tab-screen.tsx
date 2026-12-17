import { type ComponentProps } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';

// 탭 화면의 루트. 들어올 때 떠오르는 효과를 넣어 봤지만, 탭 전환 순간 화면을 그리는 일과 겹쳐 오히려 버벅여 보여서 뺐다.
// 네이티브 탭의 즉시 전환이 가장 매끄럽다.
export function TabScreen(props: ComponentProps<typeof SafeAreaView>) {
  return <SafeAreaView {...props} />;
}
