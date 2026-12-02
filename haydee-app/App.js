import 'react-native-gesture-handler';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Provider } from 'react-redux';

import { store } from './src/store/store';
import { injectStore } from './src/utils/clienteApi';
import GestorArranque from './src/components/GestorArranque';
import RateLimitBanner from './src/components/RateLimitBanner';

injectStore(store);

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Provider store={store}>
        <SafeAreaProvider>
          <View style={{ flex: 1 }}>
            <GestorArranque />
            <RateLimitBanner topOffset={62} />
          </View>
        </SafeAreaProvider>
      </Provider>
    </GestureHandlerRootView>
  );
}