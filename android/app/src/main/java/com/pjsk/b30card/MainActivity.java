package com.pjsk.b30card;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SekaiHttpPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
