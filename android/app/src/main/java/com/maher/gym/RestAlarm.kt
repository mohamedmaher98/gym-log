package com.maher.gym

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/** Rest-timer alarm: rings and vibrates at the exact end time, even with the screen off. */
class RestAlarm : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        vibrate(ctx)
        // in the foreground the page beeps by itself; outside it, show a loud notification
        if (!MainActivity.visible) notify(ctx, intent.getStringExtra("t") ?: "خلصت الراحة", intent.getStringExtra("b") ?: "يلا المجموعة الجاية")
    }

    companion object {
        private const val CHANNEL = "rest_v1"
        private const val NOTIF_ID = 7
        private val PATTERN = longArrayOf(0, 400, 150, 400, 150, 400, 600, 400, 150, 400, 150, 400)

        private fun pi(ctx: Context, title: String? = null, body: String? = null) = PendingIntent.getBroadcast(
            ctx, 1, Intent(ctx, RestAlarm::class.java).putExtra("t", title).putExtra("b", body),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        fun schedule(ctx: Context, at: Long, title: String? = null, body: String? = null) {
            val am = ctx.getSystemService(AlarmManager::class.java)
            val p = pi(ctx, title, body)
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p) // inexact fallback
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p)
            }
        }

        fun cancel(ctx: Context) {
            ctx.getSystemService(AlarmManager::class.java).cancel(pi(ctx))
            ctx.getSystemService(NotificationManager::class.java).cancel(NOTIF_ID)
        }

        fun ensureChannel(ctx: Context) {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL) != null) return
            val ch = NotificationChannel(CHANNEL, "نهاية الراحة", NotificationManager.IMPORTANCE_HIGH)
            ch.description = "بيرن لما وقت الراحة بين المجموعات يخلص"
            ch.enableVibration(true)
            ch.vibrationPattern = PATTERN
            ch.setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
            )
            nm.createNotificationChannel(ch)
        }

        private fun vibrate(ctx: Context) {
            val v: Vibrator = if (Build.VERSION.SDK_INT >= 31)
                ctx.getSystemService(VibratorManager::class.java).defaultVibrator
            else @Suppress("DEPRECATION") ctx.getSystemService(Vibrator::class.java)
            v.vibrate(VibrationEffect.createWaveform(PATTERN, -1))
        }

        private fun notify(ctx: Context, title: String, body: String) {
            ensureChannel(ctx)
            val open = PendingIntent.getActivity(
                ctx, 2, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val n = Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title)
                .setContentText(body)
                .setCategory(Notification.CATEGORY_ALARM)
                .setContentIntent(open)
                .setAutoCancel(true)
                .build()
            ctx.getSystemService(NotificationManager::class.java).notify(NOTIF_ID, n)
        }
    }
}
