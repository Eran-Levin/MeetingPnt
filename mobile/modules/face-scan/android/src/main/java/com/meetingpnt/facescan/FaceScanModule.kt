package com.meetingpnt.facescan

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class FaceScanModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FaceScan")

    View(FaceScanView::class) {
      Events("onFaces", "onScanError")

      Prop("facing") { view: FaceScanView, facing: String ->
        view.setFacing(facing)
      }
    }
  }
}
