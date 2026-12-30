import { useLocalSearchParams } from 'expo-router';
import { FaceScanScreen } from '../../../../../../src/features/faceScan/FaceScanScreen';

export default function ScanRoute() {
  const { groupId, activityId } = useLocalSearchParams<{ groupId: string; activityId: string }>();
  return <FaceScanScreen groupId={groupId} activityId={activityId} />;
}
