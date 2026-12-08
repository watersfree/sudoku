package com.zorekey.sudoku;

import static org.junit.Assert.*;

import org.junit.Test;

/**
 * Local JVM unit tests verifying Android build configuration metadata.
 */
public class ExampleUnitTest {

    @Test
    public void buildConfig_matchesExpectedApplicationIdentity() {
        assertEquals("com.zorekey.sudoku", BuildConfig.APPLICATION_ID);
        assertNotNull(BuildConfig.VERSION_NAME);
        assertFalse(BuildConfig.VERSION_NAME.trim().isEmpty());
        assertTrue("Expected positive versionCode", BuildConfig.VERSION_CODE > 0);
    }
}
