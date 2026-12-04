import { initializeApp } from 'firebase/app';
import { getDatabase } from 'firebase/database';

const firebaseConfig = {
  apiKey: 'AIzaSyAa_Pur4rf14nCe02Dd7yBt_5crxz0AVVY',
  authDomain: 'laboratorioinstrumentaca-c8d6a.firebaseapp.com',
  databaseURL: 'https://laboratorioinstrumentaca-c8d6a-default-rtdb.firebaseio.com',
  projectId: 'laboratorioinstrumentaca-c8d6a',
  storageBucket: 'laboratorioinstrumentaca-c8d6a.firebasestorage.app',
  messagingSenderId: '934798615314',
  appId: '1:934798615314:web:37e1006a7e64a4c76609cb',
};

const app = initializeApp(firebaseConfig);
export const database = getDatabase(app);
