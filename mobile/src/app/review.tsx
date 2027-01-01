import { TaskList } from '@/components/Task';
import { Body, Empty, Loading, Trouble } from '@/components/ui';
import { useTasks } from '@/lib/queries';

/** Finished work that waits for this user. */
export default function Review() {
  const { data, error, refetch } = useTasks({ view: 'review' });
  return (
    <Body refresh={refetch}>
      {error && !data ? <Trouble retry={() => void refetch()} /> : !data ? <Loading />
        : !data.length ? <Empty icon="clipboard-check-outline" title="Nothing waits for your approval">Work that needs your approval appears here when it is finished.</Empty>
        : <TaskList tasks={data} />}
    </Body>
  );
}
