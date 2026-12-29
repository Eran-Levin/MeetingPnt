import { FaceScanView } from '../../../modules/face-scan';

/** Only the staging app shows the test (MPNT-43), and only a build that can actually do it. */
export const faceTestAvailable = process.env.EXPO_PUBLIC_FACE_TEST === 'on' && FaceScanView !== null;
