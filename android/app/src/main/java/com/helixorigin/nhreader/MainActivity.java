package com.helixorigin.nhreader;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(HelixSecureStoragePlugin.class);
        registerPlugin(HelixCloudflarePlugin.class);
        registerPlugin(HelixDownloadsPlugin.class);
        super.onCreate(savedInstanceState);
        if (getBridge() != null) {
            getBridge().setWebViewClient(new HelixOfflineWebViewClient(getBridge(), getApplicationContext()));
        }
        EdgeToEdge.enable(this);
    }
}
