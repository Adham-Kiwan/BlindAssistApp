import { registerRootComponent } from 'expo';

import App from './App';

// TEMP P7 by-ear debug: print any uncaught JavaScript error before React Native handles it, to find
// what restarts the app after an answer.
const previousHandler = globalThis.ErrorUtils?.getGlobalHandler();
globalThis.ErrorUtils?.setGlobalHandler((error, isFatal) => {
  console.log(`[crash] fatal=${isFatal} ${error?.message}\n${error?.stack}`);
  previousHandler?.(error, isFatal);
});

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);
