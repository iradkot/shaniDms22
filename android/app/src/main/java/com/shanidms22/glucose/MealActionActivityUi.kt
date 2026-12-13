package com.shanidms22.glucose

import android.app.Activity
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import com.shanidms22.R
import kotlin.math.roundToInt

/** The widget opens a single, scrollable native screen even when React is suspended. */
internal class MealActivityUi(private val activity: Activity, title: String) {
  val ink = Color.rgb(241, 248, 255)
  val muted = Color.rgb(185, 201, 219)
  val mint = Color.rgb(112, 225, 201)
  val amber = Color.rgb(255, 208, 134)
  val rose = Color.rgb(255, 160, 174)
  private val tile = Color.rgb(32, 52, 72)
  private val dark = Color.rgb(15, 29, 44)
  private val page = LinearLayout(activity).apply {
    orientation = LinearLayout.VERTICAL
    setPadding(dp(20), dp(18), dp(20), dp(26))
    showDividers = LinearLayout.SHOW_DIVIDER_MIDDLE
    dividerDrawable = GradientDrawable().apply { setSize(1, dp(14)) }
  }

  init {
    val scroll = ScrollView(activity).apply {
      isFillViewport = true
      fitsSystemWindows = true
      background = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(Color.rgb(20, 47, 61), dark))
      addView(page, MATCH_PARENT, WRAP_CONTENT)
    }
    activity.setContentView(scroll)
    activity.title = title
    label(title, ink, 24f, true)
  }

  private fun dp(value: Int) = (activity.resources.displayMetrics.density * value).roundToInt()

  private fun rounded(fill: Int, border: Int = fill) = GradientDrawable().apply {
    cornerRadius = dp(14).toFloat()
    setColor(fill)
    setStroke(dp(1), border)
  }

  private fun <T : View> add(view: T, parent: LinearLayout = page): T {
    val params = if (parent.orientation == LinearLayout.HORIZONTAL) {
      LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f)
    } else {
      LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
    }
    parent.addView(view, params)
    return view
  }

  fun row() = add(LinearLayout(activity).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    showDividers = LinearLayout.SHOW_DIVIDER_MIDDLE
    dividerDrawable = GradientDrawable().apply { setSize(dp(8), 1) }
  })

  fun label(
    value: String,
    color: Int = muted,
    sp: Float = 15f,
    strong: Boolean = false,
    parent: LinearLayout = page,
  ) = add(TextView(activity).apply {
    text = value
    textAlignment = View.TEXT_ALIGNMENT_VIEW_START
    setTextColor(color)
    textSize = sp
    if (strong) setTypeface(typeface, Typeface.BOLD)
    setLineSpacing(dp(2).toFloat(), 1f)
  }, parent)

  fun button(
    textValue: String,
    parent: LinearLayout = page,
    primary: Boolean = false,
    color: Int = ink,
    click: (Button) -> Unit,
  ) = add(Button(activity).apply {
    text = textValue
    setTextColor(if (primary) dark else color)
    textSize = 16f
    isAllCaps = false
    minimumHeight = dp(52)
    minimumWidth = 0
    setPadding(dp(5), dp(12), dp(5), dp(12))
    background = RippleDrawable(ColorStateList.valueOf(0x38ffffff), rounded(if (primary) mint else tile), null)
    setOnClickListener { click(this) }
  }, parent)

  fun amount(parent: LinearLayout, title: String, value: String): EditText {
    val column = add(LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL }, parent)
    val caption = label(title, muted, 14f, parent = column)
    val field = add(EditText(activity).apply {
      id = View.generateViewId()
      background = rounded(tile, Color.rgb(75, 99, 123))
      gravity = Gravity.CENTER
      minimumHeight = dp(52)
      setPadding(dp(4), dp(10), dp(4), dp(10))
      textDirection = View.TEXT_DIRECTION_LTR
      textSize = 18f
      setTextColor(ink)
      setHintTextColor(muted)
      // A filtering key listener could silently turn pasted “-4” into “4”.
      // Request a decimal keyboard but validate the original input on submit.
      setRawInputType(InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
      setText(value)
      setSelectAllOnFocus(true)
      isSingleLine = true
      isSaveEnabled = false
    }, column)
    caption.labelFor = field.id
    return field
  }

  fun speed(initial: MealSpeed, onChange: (MealSpeed) -> Unit) {
    label(activity.getString(R.string.meal_activity_absorption), ink, 16f, true)
    val parent = row()
    val buttons = mutableMapOf<MealSpeed, Button>()
    fun select(speed: MealSpeed) {
      buttons.forEach { (kind, view) ->
        val active = kind == speed
        view.isSelected = active
        view.setTextColor(if (active) mint else ink)
        view.background = if (active) rounded(Color.rgb(32, 72, 68), mint) else rounded(tile)
      }
    }
    for (kind in MealSpeed.entries) {
      buttons[kind] = button(kind.emoji + "\n" + activity.mealSpeedLabel(kind), parent) {
        select(kind)
        onChange(kind)
      }
    }
    select(initial)
  }

  fun syncSwitch(enabled: Boolean) = add(Switch(activity).apply {
    text = activity.getString(R.string.meal_activity_sync)
    textSize = 17f
    setTextColor(ink)
    minimumHeight = dp(50)
    switchPadding = dp(12)
    thumbTintList = ColorStateList.valueOf(ink)
    trackTintList = ColorStateList(
      arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(mint, Color.rgb(83, 106, 128)),
    )
    isChecked = enabled
    setPadding(dp(10), dp(9), dp(10), dp(9))
    background = rounded(tile)
  })
}
