package com.meridian.apexshift;

import android.app.Activity;
import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.Surface;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

public final class GameActivity extends Activity implements SensorEventListener {
    private static final String GAME = "file:///android_asset/index.html";
    private WebView web;
    private Lan lan;
    private WifiManager.MulticastLock wifiLock;
    private SensorManager sensors;
    private Sensor tiltSensor;
    private long lastTilt;
    private boolean tiltEnabled;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setDecorFitsSystemWindows(false);

        sensors = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        tiltSensor = sensors.getDefaultSensor(Sensor.TYPE_GRAVITY);
        if (tiltSensor == null) tiltSensor = sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wifi != null) {
            wifiLock = wifi.createMulticastLock("Apex Shift room discovery");
            wifiLock.setReferenceCounted(false);
        }
        lan = new Lan(this::networkEvent);
        web = new WebView(this);
        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        web.setBackgroundColor(0xff1a2532);
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setBlockNetworkLoads(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !GAME.equals(request.getUrl().toString());
            }
        });
        // File access stays disabled for ordinary file URLs. Android asset URLs remain available.
        web.addJavascriptInterface(new Bridge(), "ApexAndroid");
        setContentView(web);
        hideBars();
        web.loadUrl(GAME);
    }

    private void hideBars() {
        WindowInsetsController controller = getWindow().getDecorView().getWindowInsetsController();
        if (controller == null) return;
        controller.hide(WindowInsets.Type.systemBars());
        controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) hideBars();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
        registerTilt();
    }

    @Override protected void onPause() {
        invoke("apexSuspend()");
        sensors.unregisterListener(this);
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        lan.close();
        releaseWifi();
        if (web != null) {
            web.removeJavascriptInterface("ApexAndroid");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        invoke("apexBack()");
    }

    private void invoke(String call) {
        runOnUiThread(() -> {
            if (web != null) web.evaluateJavascript("window." + call, null);
        });
    }

    private void networkEvent(String type, String id, String data) {
        invoke("apexNetwork(" + JSONObject.quote(type) + "," + JSONObject.quote(id) + "," + JSONObject.quote(data) + ")");
    }

    private void lockWifi() {
        if (wifiLock != null && !wifiLock.isHeld()) {
            try {
                wifiLock.acquire();
            } catch (SecurityException denied) {
                networkEvent("notice", "", "Room discovery may be limited. Manual IP is available.");
            }
        }
    }

    private void releaseWifi() {
        if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
    }

    private void registerTilt() {
        sensors.unregisterListener(this);
        if (tiltEnabled && tiltSensor != null) sensors.registerListener(this, tiltSensor, SensorManager.SENSOR_DELAY_GAME);
    }

    @Override public void onSensorChanged(SensorEvent event) {
        if (event.timestamp - lastTilt < 24_000_000L) return;
        lastTilt = event.timestamp;
        int rotation = getDisplay().getRotation();
        float lateral = rotation == Surface.ROTATION_270 ? -event.values[1] : event.values[1];
        invoke("apexTilt(" + lateral + ")");
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    private static boolean gamepad(int source) {
        return (source & InputDevice.SOURCE_GAMEPAD) == InputDevice.SOURCE_GAMEPAD ||
            (source & InputDevice.SOURCE_JOYSTICK) == InputDevice.SOURCE_JOYSTICK;
    }

    @Override public boolean dispatchGenericMotionEvent(MotionEvent event) {
        if (gamepad(event.getSource()) && event.getAction() == MotionEvent.ACTION_MOVE) {
            float steer = event.getAxisValue(MotionEvent.AXIS_X);
            if (Math.abs(steer) < .15f) steer = event.getAxisValue(MotionEvent.AXIS_HAT_X);
            float gas = Math.max(event.getAxisValue(MotionEvent.AXIS_RTRIGGER), event.getAxisValue(MotionEvent.AXIS_GAS));
            float brake = Math.max(event.getAxisValue(MotionEvent.AXIS_LTRIGGER), event.getAxisValue(MotionEvent.AXIS_BRAKE));
            invoke("apexPadAxis(" + steer + "," + gas + "," + brake + ")");
            return true;
        }
        return super.dispatchGenericMotionEvent(event);
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (gamepad(event.getSource())) {
            String button;
            switch (event.getKeyCode()) {
                case KeyEvent.KEYCODE_BUTTON_A: button = "gas"; break;
                case KeyEvent.KEYCODE_BUTTON_X: button = "handbrake"; break;
                case KeyEvent.KEYCODE_BUTTON_B: button = "brake"; break;
                case KeyEvent.KEYCODE_BUTTON_Y: button = "reset"; break;
                case KeyEvent.KEYCODE_DPAD_LEFT: button = "left"; break;
                case KeyEvent.KEYCODE_DPAD_RIGHT: button = "right"; break;
                case KeyEvent.KEYCODE_BUTTON_START: button = "menu"; break;
                default: return super.dispatchKeyEvent(event);
            }
            if (event.getRepeatCount() == 0) {
                invoke("apexPadKey(" + JSONObject.quote(button) + "," + (event.getAction() == KeyEvent.ACTION_DOWN) + ")");
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    final class Bridge {
        @JavascriptInterface public void host(String label) { runOnUiThread(GameActivity.this::lockWifi); lan.open(label); }
        @JavascriptInterface public void discover() { runOnUiThread(GameActivity.this::lockWifi); lan.browse(); }
        @JavascriptInterface public void join(String address) { lan.join(address); }
        @JavascriptInterface public void send(String id, String message) { lan.send(id, message); }
        @JavascriptInterface public void advertise(boolean open) { lan.setDiscoverable(open); }
        @JavascriptInterface public void leave() { lan.leave(); runOnUiThread(GameActivity.this::releaseWifi); }
        @JavascriptInterface public void tilt(boolean enabled) {
            runOnUiThread(() -> { tiltEnabled = enabled; registerTilt(); });
        }
        @JavascriptInterface public void buzz() {
            Vibrator vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator != null && vibrator.hasVibrator()) {
                vibrator.vibrate(VibrationEffect.createOneShot(24, VibrationEffect.DEFAULT_AMPLITUDE));
            }
        }
    }
}
