package com.meetingpnt.facescan

import android.content.Context
import org.opencv.android.OpenCVLoader
import org.opencv.core.Mat
import org.opencv.core.Size
import org.opencv.imgproc.Imgproc
import org.opencv.objdetect.FaceDetectorYN
import org.opencv.objdetect.FaceRecognizerSF
import java.io.File
import kotlin.math.max
import kotlin.math.sqrt

/** A face in one frame: where it is, in that frame's pixels, and the signature that identifies it. */
class DetectedFace(
  val x: Double,
  val y: Double,
  val width: Double,
  val height: Double,
  val signature: List<Double>,
)

/**
 * Finds the faces in a picture and turns each into a 128-number signature. Two signatures of one
 * person point the same way, so comparing them is a dot product, done in JavaScript.
 *
 * Everything happens on the phone and nothing is kept: the picture is gone once the frame is done.
 * Not thread-safe; the scan view calls it from a single analysis thread.
 */
class FaceEngine(context: Context) {
  private val detector: FaceDetectorYN
  private val recognizer: FaceRecognizerSF

  init {
    check(OpenCVLoader.initLocal()) { "OpenCV did not load" }
    detector = FaceDetectorYN.create(
      modelFile(context, "yunet.onnx"), "", Size(320.0, 320.0), MIN_CONFIDENCE, 0.3f, 50,
    )
    recognizer = FaceRecognizerSF.create(modelFile(context, "sface.onnx"), "")
  }

  fun analyze(bgr: Mat): List<DetectedFace> {
    // Faces are found on a smaller copy, which is most of the speed, but the signature is taken
    // from the full picture, where someone a few steps away still has enough detail.
    val scale = max(1.0, max(bgr.cols(), bgr.rows()) / DETECT_LONG_SIDE)
    val small = Mat()
    val rows = Mat()
    try {
      Imgproc.resize(bgr, small, Size(bgr.cols() / scale, bgr.rows() / scale), 0.0, 0.0, Imgproc.INTER_AREA)
      detector.inputSize = small.size()
      detector.detect(small, rows)
      return (0 until rows.rows()).map { describe(bgr, rows, it, scale) }
    } finally {
      small.release()
      rows.release()
    }
  }

  private fun describe(bgr: Mat, rows: Mat, index: Int, scale: Double): DetectedFace {
    // x, y, width, height, then five landmarks (x, y each), then the confidence.
    val values = FloatArray(15)
    rows.get(index, 0, values)
    for (i in 0 until 14) values[i] = (values[i] * scale).toFloat()

    val face = Mat(1, 15, rows.type())
    val aligned = Mat()
    val feature = Mat()
    try {
      face.put(0, 0, values)
      recognizer.alignCrop(bgr, face, aligned)
      recognizer.feature(aligned, feature)
      val raw = FloatArray(feature.total().toInt())
      feature.get(0, 0, raw)
      val length = sqrt(raw.sumOf { it.toDouble() * it }).coerceAtLeast(1e-9)
      return DetectedFace(
        values[0].toDouble(),
        values[1].toDouble(),
        values[2].toDouble(),
        values[3].toDouble(),
        raw.map { it / length },
      )
    } finally {
      face.release()
      aligned.release()
      feature.release()
    }
  }

  /** OpenCV reads models from a path, and assets have none, so each is copied out once. */
  private fun modelFile(context: Context, name: String): String {
    val target = File(context.noBackupFilesDir, "face-$name")
    val expected = context.assets.open(name).use { it.available().toLong() }
    if (!target.exists() || target.length() != expected) {
      context.assets.open(name).use { input -> target.outputStream().use { input.copyTo(it) } }
    }
    return target.path
  }

  private companion object {
    const val MIN_CONFIDENCE = 0.8f
    const val DETECT_LONG_SIDE = 640.0
  }
}
