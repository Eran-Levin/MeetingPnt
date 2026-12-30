package com.meetingpnt.facescan

import android.content.Context
import android.os.SystemClock
import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.imgproc.Imgproc
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** A live camera that reports the faces in each frame it has time to look at. */
class FaceScanView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onFaces by EventDispatcher()
  private val onScanError by EventDispatcher()

  // Without this React Native never lays out the camera preview, and it stays black.
  override val shouldUseAndroidLayout = true

  private val preview = PreviewView(context).apply {
    layoutParams = LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    // A TextureView is clipped and layered like any other view, so names can be drawn over it.
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }

  private var selector = CameraSelector.DEFAULT_BACK_CAMERA
  private var provider: ProcessCameraProvider? = null
  private var useCases: Array<androidx.camera.core.UseCase> = emptyArray()
  private var worker: ExecutorService? = null
  private var attached = false

  init {
    addView(preview)
  }

  fun setFacing(facing: String) {
    val next =
      if (facing == "front") CameraSelector.DEFAULT_FRONT_CAMERA else CameraSelector.DEFAULT_BACK_CAMERA
    if (next == selector) return
    selector = next
    if (attached) {
      stop()
      start()
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    attached = true
    start()
  }

  override fun onDetachedFromWindow() {
    attached = false
    stop()
    super.onDetachedFromWindow()
  }

  private fun start() {
    val executor = Executors.newSingleThreadExecutor()
    worker = executor
    val future = ProcessCameraProvider.getInstance(context)
    future.addListener({
      // Closed, or switched to the other camera, while this one was still starting.
      if (worker !== executor) return@addListener
      try {
        bind(future.get(), executor)
      } catch (err: Exception) {
        report(err)
      }
    }, ContextCompat.getMainExecutor(context))
  }

  private fun stop() {
    provider?.unbind(*useCases)
    useCases = emptyArray()
    // Not shutdownNow: interrupting OpenCV mid-frame is worse than letting one frame finish.
    worker?.shutdown()
    worker = null
  }

  private fun bind(cameras: ProcessCameraProvider, executor: ExecutorService) {
    val owner = appContext.currentActivity as? LifecycleOwner ?: error("No activity to run the camera in")

    // The same shape for both, so a face lands at the same place in the frame and on screen.
    val shape = AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY
    val live = Preview.Builder()
      .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(shape).build())
      .build()
      .also { it.surfaceProvider = preview.surfaceProvider }

    val analysis = ImageAnalysis.Builder()
      .setResolutionSelector(
        ResolutionSelector.Builder()
          .setAspectRatioStrategy(shape)
          .setResolutionStrategy(
            ResolutionStrategy(
              Size(1280, 960),
              ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER,
            ),
          )
          .build(),
      )
      .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
      .setOutputImageRotationEnabled(true)
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .build()

    // Loaded on the analysis thread with the first frame: it takes long enough to freeze the screen.
    var engine: FaceEngine? = null
    var failed = false
    analysis.setAnalyzer(executor) { frame ->
      frame.use {
        if (failed) return@use
        try {
          val ready = engine ?: FaceEngine(context.applicationContext).also { engine = it }
          look(ready, it, executor)
        } catch (err: Throwable) {
          // Once is enough: a model that can't load would otherwise report on every frame.
          failed = true
          report(err)
        }
      }
    }

    cameras.bindToLifecycle(owner, selector, live, analysis)
    provider = cameras
    useCases = arrayOf(live, analysis)
  }

  private fun look(engine: FaceEngine, frame: ImageProxy, executor: ExecutorService) {
    val started = SystemClock.elapsedRealtime()
    val plane = frame.planes[0]
    val rgba = Mat(frame.height, frame.width, CvType.CV_8UC4, plane.buffer, plane.rowStride.toLong())
    val bgr = Mat()
    try {
      Imgproc.cvtColor(rgba, bgr, Imgproc.COLOR_RGBA2BGR)
      val faces = engine.analyze(bgr)
      val payload = mapOf(
        "frameWidth" to frame.width,
        "frameHeight" to frame.height,
        "elapsedMs" to (SystemClock.elapsedRealtime() - started).toInt(),
        "faces" to faces.map {
          mapOf(
            "x" to it.x,
            "y" to it.y,
            "width" to it.width,
            "height" to it.height,
            "signature" to it.signature,
          )
        },
      )
      post { if (worker === executor) onFaces(payload) }
    } finally {
      rgba.release()
      bgr.release()
    }
  }

  private fun report(err: Throwable) {
    post { onScanError(mapOf("message" to (err.message ?: err.javaClass.simpleName))) }
  }
}
