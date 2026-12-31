import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { TASK, tellOfUpdate } from './update';

// Must be defined at startup, because Android can run it without opening the app.
if (Platform.OS !== 'web')
  TaskManager.defineTask(TASK, async () => {
    try {
      await tellOfUpdate();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
