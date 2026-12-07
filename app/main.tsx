import React from 'react';
import { createRoot } from 'react-dom/client';
import { StoryMotionApp } from './storymotion/StoryMotionApp';
import { AuthGate } from './storymotion/auth/AuthGate';
import './globals.css';

// StoryMotion entry: sign-in gate first; the app then restores the person's autosaved deck.
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthGate>
      <StoryMotionApp />
    </AuthGate>
  </React.StrictMode>,
);
