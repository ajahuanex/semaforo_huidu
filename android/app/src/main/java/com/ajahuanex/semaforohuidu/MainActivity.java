package com.ajahuanex.semaforohuidu;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // El plugin de I/O de sockets debe registrarse antes de super.onCreate().
        registerPlugin(HuiduLinkPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
