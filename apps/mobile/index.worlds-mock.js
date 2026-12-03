import 'react-native-gesture-handler';
import { AppRegistry } from 'react-native';
import { name as appName } from './app.json';
import { WorldsMockApp } from './src/features/worldModes/WorldsMockApp';

AppRegistry.registerComponent(appName, () => WorldsMockApp);
