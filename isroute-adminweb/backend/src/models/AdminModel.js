const { db } = require('../config/database');

class AdminModel {
  static async findByEmail(email) {
    const snapshot = await db.collection('admins').where('email', '==', email).get();
    if (snapshot.empty) {
      return null;
    }
    const doc = snapshot.docs[0];
    return { ...doc.data(), id: doc.id };
  }

  static async findAll() {
    const snapshot = await db.collection('admins').get();
    return snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id }));
  }

  static async findByUid(uid) {
    const snapshot = await db.collection('admins').where('uid', '==', uid).get();
    if (snapshot.empty) return null;
    const doc = snapshot.docs[0];
    return { ...doc.data(), id: doc.id };
  }

  /**
   * Admin profiles are authoritative only at `admins/{id}`. No fallback to a
   * `uid` field lookup, so a profile cannot be shadowed by another document.
   */
  static async findByIdOrUid(id) {
    if (!id) return null;

    const docSnap = await db.collection('admins').doc(id).get();
    if (!docSnap.exists) return null;

    return { ...docSnap.data(), id: docSnap.id };
  }

  static async create(email, hashedPassword, role = 'brgy_admin', uid = null) {
    const docRef = uid
      ? db.collection('admins').doc(uid)
      : db.collection('admins').doc();

    await docRef.set({
      uid: uid || docRef.id,
      email,
      password: hashedPassword,
      role,
      status: 'active',
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    return { id: docRef.id };
  }

  static async deleteByUid(uid) {
    const snapshot = await db.collection('admins').where('uid', '==', uid).get();
    const batch = db.batch();
    snapshot.docs.forEach(doc => batch.delete(doc.ref));
    await batch.commit();
  }
}

module.exports = AdminModel;
