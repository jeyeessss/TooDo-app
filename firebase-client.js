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
const authSessionHintKey = 'todo-authenticated-session-v1';
function hasAuthenticatedSessionHint() {
    try {
        return sessionStorage.getItem(authSessionHintKey) === '1';
    } catch (error) {
        console.error('Could not read the authentication session hint:', error);
        return false;
    }
}

function setAuthenticatedSessionHint(isAuthenticated) {
    try {
        if (isAuthenticated) {
            sessionStorage.setItem(authSessionHintKey, '1');
        } else {
            sessionStorage.removeItem(authSessionHintKey);
        }
    } catch (error) {
        console.error('Could not update the authentication session hint:', error);
    }
}

const hasSessionHint = hasAuthenticatedSessionHint();
const authGate = document.createElement('section');
authGate.className = 'firebase-auth-gate';
authGate.setAttribute('aria-labelledby', 'firebase-auth-title');
authGate.innerHTML = `
    <img class="app-brand-mark" src="icon.png" width="44" height="44" alt="" aria-hidden="true">
    <h1 id="firebase-auth-title">Checking your sign-in...</h1>
    <p class="firebase-auth-loading" role="status" aria-live="polite">Restoring your account.</p>
    <p class="firebase-auth-description" hidden>Your tasks are private to your Google account.</p>
    <button class="google-sign-in-btn" type="button" hidden>Continue with Google</button>
    <p class="firebase-auth-error" role="status" aria-live="polite" hidden></p>
`;

const signInButton = authGate.querySelector('.google-sign-in-btn');
const authTitle = authGate.querySelector('#firebase-auth-title');
const authLoading = authGate.querySelector('.firebase-auth-loading');
const authDescription = authGate.querySelector('.firebase-auth-description');
const authError = authGate.querySelector('.firebase-auth-error');
const showSignIn = () => {
    authTitle.textContent = 'Sign in to To-Do';
    authLoading.hidden = true;
    authDescription.hidden = false;
    signInButton.hidden = false;
};

signInButton.addEventListener('click', async () => {
    signInButton.disabled = true;
    authError.textContent = '';
    authError.hidden = true;
    try {
        await window.firebaseAuth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
    } catch (error) {
        console.error('Could not sign in with Google:', error);
        authError.textContent = error.message || 'Google sign-in failed. Please try again.';
        authError.hidden = false;
    } finally {
        signInButton.disabled = false;
    }
});

if (appContainer) {
    appContainer.hidden = !hasSessionHint;
    authGate.hidden = hasSessionHint;
    appContainer.parentNode.insertBefore(authGate, appContainer);

    const header = appContainer.querySelector('.app-header');
    if (header && appContainer.classList.contains('dashboard-container')) {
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
        setAuthenticatedSessionHint(true);
        if (window.todoTaskStore) window.todoTaskStore.setUser(user);
        document.body.dataset.authenticated = 'true';
        authGate.hidden = true;
        if (appContainer) appContainer.hidden = false;
        window.dispatchEvent(new CustomEvent('firebase-auth-state', { detail: { user } }));
    } else {
        setAuthenticatedSessionHint(false);
        if (window.todoTaskStore) window.todoTaskStore.setUser(null);
        document.body.dataset.authenticated = 'false';
        showSignIn();
        authGate.hidden = false;
        if (appContainer) appContainer.hidden = true;
        window.dispatchEvent(new CustomEvent('firebase-auth-state', { detail: { user: null } }));
    }
}, error => {
    console.error('Could not restore Firebase authentication:', error);
    setAuthenticatedSessionHint(false);
    showSignIn();
    authError.textContent = error.message || 'Could not restore your sign-in. Please refresh.';
    authError.hidden = false;
    authGate.hidden = false;
    if (appContainer) appContainer.hidden = true;
});
