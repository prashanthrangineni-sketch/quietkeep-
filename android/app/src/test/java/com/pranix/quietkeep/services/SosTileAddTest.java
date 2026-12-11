package com.pranix.quietkeep.services;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Android's answer to "add the SOS tile?" becomes a word the app understands. */
public class SosTileAddTest {
    @Test public void answersBecomeWords() {
        assertEquals("added", SosTileAdd.resultWord(2));
        assertEquals("already_added", SosTileAdd.resultWord(1));
        assertEquals("not_added", SosTileAdd.resultWord(0));
        assertEquals("error_1004", SosTileAdd.resultWord(1004));
        assertEquals("error_-1", SosTileAdd.resultWord(-1));
    }

    @Test public void onlyAddedOrAlreadyAddedMeansInThePanel() {
        assertTrue(SosTileAdd.isInPanel(2));
        assertTrue(SosTileAdd.isInPanel(1));
        assertFalse(SosTileAdd.isInPanel(0));
        assertFalse(SosTileAdd.isInPanel(1004));
    }
}
