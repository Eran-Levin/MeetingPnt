import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType } from 'react';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';

/** A face in one frame, in that frame's pixels. The signature is 128 numbers of unit length. */
export interface ScannedFace {
  x: number;
  y: number;
  width: number;
  height: number;
  signature: number[];
}

export interface FacesEvent {
  frameWidth: number;
  frameHeight: number;
  elapsedMs: number;
  faces: ScannedFace[];
}

export interface FaceScanViewProps extends ViewProps {
  facing: 'front' | 'back';
  onFaces: (event: NativeSyntheticEvent<FacesEvent>) => void;
  onScanError: (event: NativeSyntheticEvent<{ message: string }>) => void;
}

/** Null where the build has no such module: iPhone, Expo Go, and any APK from before it was added. */
export const FaceScanView: ComponentType<FaceScanViewProps> | null = requireOptionalNativeModule('FaceScan')
  ? requireNativeView<FaceScanViewProps>('FaceScan')
  : null;
