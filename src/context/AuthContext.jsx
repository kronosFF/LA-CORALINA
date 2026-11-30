import React, { createContext, useState, useEffect } from "react";
import {
  collection,
  updateDoc,
  deleteDoc,
  doc,
  query,
  orderBy,
  onSnapshot,
  addDoc,
  getDocs,
  where,
  limit,
} from "firebase/firestore";
import { db } from "../config/firebase";
import { useToast } from "./ToastContext";
import { reportError } from "../utils/errorReporter";

export const AuthContext = createContext();

const SESSION_KEY = "coralina_session";

const readSession = () => {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
};
const saveSession = (id) => {
  try {
    localStorage.setItem(SESSION_KEY, id);
  } catch {
    /* sin almacenamiento: se ignora */
  }
};
const clearSession = () => {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* se ignora */
  }
};

// La contraseña NUNCA se guarda en la memoria de la app
// eslint-disable-next-line no-unused-vars
const stripPassword = ({ password, ...rest }) => rest;

export function AuthProvider({ children }) {
  const { addToast } = useToast();

  const [user, setUser] = useState(null);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);

  // ==========================================
  // Cargar usuarios
  // ==========================================
  useEffect(() => {
    const q = query(collection(db, "users"), orderBy("name"));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const usersList = [];
        snapshot.forEach((d) => {
          usersList.push({ id: d.id, ...stripPassword(d.data()) });
        });

        setUsers(usersList);
        setLoading(false);
      },
      (error) => {
        reportError({
          code: "ERR-AUTH-006",
          message: "No se pudo cargar la lista de usuarios",
          error,
        });
        setLoading(false);
      },
    );
    return () => unsubscribe();
  }, []);

  // ==========================================
  // Restaurar la sesión al recargar y mantenerla al día
  // (si bloquean o eliminan al usuario, se cierra su sesión)
  // ==========================================
  useEffect(() => {
    if (users.length === 0) return;

    const id = user?.id || readSession();
    if (!id) return;

    const fresh = users.find((u) => u.id === id);

    if (!fresh || fresh.active === false) {
      clearSession();
      if (user) setUser(null);
      return;
    }

    const changed =
      !user ||
      user.name !== fresh.name ||
      user.role !== fresh.role ||
      user.active !== fresh.active ||
      user.username !== fresh.username ||
      user.photo !== fresh.photo;

    if (changed) setUser(fresh);
  }, [users, user]);

  // ==========================================
  // Notificaciones (solo vendedores)
  // ==========================================
  useEffect(() => {
    if (!user || user.role !== "vendedor") {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    const q = query(
      collection(db, `notifications_${user.id}`),
      orderBy("createdAt", "desc"),
      limit(50),
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const notifs = [];
        let unread = 0;
        snapshot.forEach((d) => {
          const notif = { id: d.id, ...d.data() };
          notifs.push(notif);
          if (!notif.read) unread++;
        });
        setNotifications(notifs);
        setUnreadCount(unread);
      },
      (error) => {
        reportError({
          code: "ERR-AUTH-008",
          message: "No se pudieron cargar las notificaciones",
          error,
          showToast: false,
        });
      },
    );
    return () => unsubscribe();
  }, [user]);

  // ==========================================
  // LOGIN
  // ==========================================
  const login = async (username, password) => {
    try {
      const q = query(
        collection(db, "users"),
        where("username", "==", (username || "").trim()),
        where("password", "==", password),
        limit(1),
      );
      const querySnapshot = await getDocs(q);

      if (querySnapshot.empty) {
        addToast("❌ Usuario o contraseña incorrectos", "error");
        return false;
      }

      const userDoc = querySnapshot.docs[0];
      const userData = userDoc.data();

      if (userData.active === false) {
        addToast("❌ Este usuario está bloqueado. Habla con gerencia.", "error");
        return false;
      }

      setUser({ id: userDoc.id, ...stripPassword(userData) });
      saveSession(userDoc.id);
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-001",
        message: "No se pudo iniciar sesión. Revisa tu conexión.",
        process: "Iniciar sesión",
        error,
      });
      return false;
    }
  };

  const logout = () => {
    clearSession();
    setUser(null);
  };

  // ==========================================
  // USUARIOS
  // ==========================================
  const addUser = async (newUser) => {
    if (!newUser.name || !newUser.username || !newUser.password) {
      addToast("❌ Nombre, usuario y contraseña requeridos", "error");
      return false;
    }

    const exists = users.some((u) => u.username === newUser.username.trim());
    if (exists) {
      addToast("❌ Ya existe un usuario con ese nombre", "error");
      return false;
    }

    try {
      await addDoc(collection(db, "users"), {
        name: newUser.name.trim(),
        username: newUser.username.trim(),
        password: newUser.password,
        role: newUser.role,
        active: true,
        photo: newUser.photo || null,
      });
      addToast("✅ Usuario creado", "success");
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-002",
        message: "Error al crear el usuario",
        process: "Crear usuario",
        error,
      });
      return false;
    }
  };

  const updatePassword = async (userId, newPassword) => {
    if (!newPassword || newPassword.length < 4) {
      addToast("❌ La contraseña debe tener al menos 4 caracteres", "error");
      return false;
    }
    try {
      await updateDoc(doc(db, "users", userId), { password: newPassword });
      addToast("✅ Contraseña actualizada", "success");
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-003",
        message: "Error al actualizar la contraseña",
        process: "Cambiar contraseña",
        error,
      });
      return false;
    }
  };

  const updateUser = async (updatedUser) => {
    if (!updatedUser.name) {
      addToast("❌ El nombre es requerido", "error");
      return false;
    }
    try {
      await updateDoc(doc(db, "users", updatedUser.id), {
        name: updatedUser.name.trim(),
        role: updatedUser.role,
        active: updatedUser.active,
        photo: updatedUser.photo || null,
      });
      addToast("✅ Usuario actualizado", "success");
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-004",
        message: "Error al actualizar el usuario",
        process: "Editar usuario",
        error,
      });
      return false;
    }
  };

  const updateUserPhoto = async (userId, photo) => {
    try {
      await updateDoc(doc(db, "users", userId), { photo: photo || null });
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-004",
        message: "No se pudo actualizar la foto del usuario",
        process: "Editar usuario",
        error,
      });
      return false;
    }
  };

  const toggleUserStatus = async (id, currentActive) => {
    if (
      !confirm(
        currentActive ? "¿Bloquear este usuario?" : "¿Activar este usuario?",
      )
    )
      return false;
    try {
      await updateDoc(doc(db, "users", id), { active: !currentActive });
      addToast(
        currentActive ? "✅ Usuario bloqueado" : "✅ Usuario activado",
        "success",
      );
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-004",
        message: "Error al cambiar el estado del usuario",
        process: "Bloquear/activar usuario",
        error,
      });
      return false;
    }
  };

  const deleteUser = async (id) => {
    if (!confirm("¿Eliminar este usuario?")) return false;
    try {
      await deleteDoc(doc(db, "users", id));
      addToast("✅ Usuario eliminado", "success");
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-005",
        message: "Error al eliminar el usuario",
        process: "Eliminar usuario",
        error,
      });
      return false;
    }
  };

  // ==========================================
  // NOTIFICACIONES
  // ==========================================
  const sendNotification = async (sellerId, title, message, orderId) => {
    if (!sellerId) return false;
    try {
      await addDoc(collection(db, `notifications_${sellerId}`), {
        title,
        message,
        orderId,
        read: false,
        createdAt: new Date(),
      });
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-008",
        message: "No se pudo enviar la notificación al vendedor",
        process: "Notificar al vendedor",
        error,
        showToast: false,
      });
      return false;
    }
  };

  const markNotificationAsRead = async (sellerId, notificationId) => {
    try {
      await updateDoc(doc(db, `notifications_${sellerId}`, notificationId), {
        read: true,
      });
      return true;
    } catch (error) {
      reportError({
        code: "ERR-AUTH-008",
        message: "No se pudo marcar la notificación como leída",
        error,
        showToast: false,
      });
      return false;
    }
  };

  const getActiveSellers = () =>
    users.filter((u) => u.role === "vendedor" && u.active === true);

  // Mientras se restaura la sesión guardada no se muestra el login
  const restoringSession = loading && !user && !!readSession();

  return (
    <AuthContext.Provider
      value={{
        user,
        users,
        loading,
        restoringSession,
        notifications,
        unreadCount,
        login,
        logout,
        addUser,
        updateUser,
        updateUserPhoto,
        updatePassword,
        deleteUser,
        toggleUserStatus,
        getActiveSellers,
        sendNotification,
        markNotificationAsRead,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}