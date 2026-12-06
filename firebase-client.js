const firebaseConfig = {
    apiKey: "AIzaSyAlnAP_Ka3sJjAcFt0og2Hq0Md12iz_eCs",
    authDomain: "too-do-a9cde.firebaseapp.com",
    projectId: "too-do-a9cde",
    storageBucket: "too-do-a9cde.firebasestorage.app",
    messagingSenderId: "515679016281",
    appId: "1:515679016281:web:d984a9117a45e749246848",
    measurementId: "G-HLNXWJEYV0"
};

firebase.initializeApp(firebaseConfig);
window.firebaseAuth = firebase.auth();
window.firebaseDb = firebase.firestore();

const appContainer = document.querySelector('.app-container');
const authGate = document.createElement('section');
authGate.className = 'firebase-auth-gate';
authGate.setAttribute('aria-labelledby', 'firebase-auth-title');
authGate.innerHTML = `
    <h1 id="firebase-auth-title">Sign in to To-Do</h1>
    <p>Your tasks are private to your Google account.</p>
    <button class="google-sign-in-btn" type="button">Continue with Google</button>
    <p class="firebase-auth-error" role="status" aria-live="polite"></p>
`;

const signInButton = authGate.querySelector('.google-sign-in-btn');
const authError = authGate.querySelector('.firebase-auth-error');
signInButton.addEventListener('click', async () => {
    signInButton.disabled = true;
    authError.textContent = '';
    try {
        await window.firebaseAuth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
    } catch (error) {
        console.error('Could not sign in with Google:', error);
        authError.textContent = error.message || 'Google sign-in failed. Please try again.';
    } finally {
        signInButton.disabled = false;
    }
});

if (appContainer) {
    appContainer.hidden = true;
    appContainer.parentNode.insertBefore(authGate, appContainer);

    const header = appContainer.querySelector('.app-header');
    if (header) {
        const signOutButton = document.createElement('button');
        signOutButton.className = 'firebase-sign-out-btn';
        signOutButton.type = 'button';
        signOutButton.textContent = 'Sign out';
        signOutButton.addEventListener('click', async () => {
            signOutButton.disabled = true;
            try {
                await window.firebaseAuth.signOut();
            } catch (error) {
                console.error('Could not sign out:', error);
                const syncStatus = appContainer.querySelector('#sync-status');
                if (syncStatus) {
                    const detail = error.message || 'Sign-out failed. Please try again.';
                    syncStatus.textContent = `Sign-out failed: ${detail}`;
                    syncStatus.dataset.syncError = 'true';
                }
            } finally {
                signOutButton.disabled = false;
            }
        });
        header.insertBefore(signOutButton, header.firstChild);
    }
}

window.firebaseAuth.onAuthStateChanged(user => {
    window.firebaseCurrentUser = user;
    if (user) {
        if (window.todoTaskStore) window.todoTaskStore.setUser(user);
        document.body.dataset.authenticated = 'true';
        authGate.hidden = true;
        if (appContainer) appContainer.hidden = false;
        window.dispatchEvent(new CustomEvent('firebase-auth-state', { detail: { user } }));
    } else {
        if (window.todoTaskStore) window.todoTaskStore.setUser(null);
        document.body.dataset.authenticated = 'false';
        authGate.hidden = false;
        if (appContainer) appContainer.hidden = true;
        window.dispatchEvent(new CustomEvent('firebase-auth-state', { detail: { user: null } }));
    }
}, error => {
    console.error('Could not restore Firebase authentication:', error);
    authError.textContent = error.message || 'Could not restore your sign-in. Please refresh.';
});
