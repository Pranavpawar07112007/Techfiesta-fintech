'use client';

import {
  addDoc,
  deleteDoc,
  setDoc,
  updateDoc,
  type LocalCollectionRef,
  type LocalDocRef,
} from './db-client';

export function setDocumentNonBlocking(
  docRef: LocalDocRef,
  data: Record<string, any>,
  options?: { merge?: boolean }
) {
  setDoc(docRef, data, options).catch((error) => {
    console.error('Error setting local document:', docRef.path, error);
  });
}

export function addDocumentNonBlocking(
  colRef: LocalCollectionRef,
  data: Record<string, any>
) {
  return addDoc(colRef, data).catch((error) => {
    console.error('Error adding local document:', colRef.path, error);
    return undefined;
  });
}

export function updateDocumentNonBlocking(
  docRef: LocalDocRef,
  data: Record<string, any>
) {
  updateDoc(docRef, data).catch((error) => {
    console.error('Error updating local document:', docRef.path, error);
  });
}

export function deleteDocumentNonBlocking(docRef: LocalDocRef) {
  deleteDoc(docRef).catch((error) => {
    console.error('Error deleting local document:', docRef.path, error);
  });
}
