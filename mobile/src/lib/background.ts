import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { TASK, tellOfUpdate } from './update';

// Android starts this without opening the app, so it has to be known from the first line on.
if (Platform.OS !== 'web')
  TaskManager.defineTask(TASK, async () => {
    try {
      await tellOfUpdate();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
