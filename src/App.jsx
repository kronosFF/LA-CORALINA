import { useContext, useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthContext } from "./context/AuthContext";
import { setErrorUser } from "./utils/errorReporter";
import Login from "./pages/login/login";
import Dashboard from "./pages/dashboard/Dashboard";
import Orders from "./pages/orders/Orders";
import CreateOrder from "./pages/createOrder/CreateOrder";
import Users from "./pages/users/Users";
import Products from "./pages/products/Products";
import Clients from "./pages/clients/Clients";
import Stock from "./pages/stock/Stock";
import Expenses from "./pages/expenses/Expenses";
import Board from "./pages/board/Board";
import MyJourney from "./pages/jornada/MyJourney";
import CloseJourney from "./pages/jornada/CloseJourney";
import MyClosings from "./pages/jornada/MyClosings";
import Closings from "./pages/cuadres/Closings";
import ClosingDetail from "./pages/cuadres/ClosingDetail";
import Cartera from "./pages/cartera/Cartera";
import ClientAccount from "./pages/cartera/ClientAccount";
import MyCredits from "./pages/cartera/MyCredits";
import OrderAudits from "./pages/OrderAudits/OrderAudits";
import Exports from "./pages/exports/Exports";
import Recuento from "./pages/recuento/Recuento";
import Layout from "./components/layout/Layout";

//comentario de prueba para cloude code

function ProtectedRoute({ allowedRoles, children }) {
  const { user } = useContext(AuthContext);
  if (!user) return <Navigate to="/" replace />;
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to="/" replace />;
  }
  return children;
}

export default function App() {
  const { user, restoringSession } = useContext(AuthContext);

  // El reporte de errores necesita saber quién tiene la sesión
  useEffect(() => {
    setErrorUser(user);
  }, [user]);

  const USUARIOS = ["gerencia"];
  const PEDIDOS = ["gerencia", "planta", "vendedor"];
  const GASTOS = ["gerencia", "planta", "vendedor"];
  const PRODUCTOS = ["gerencia", "planta"];
  const STOCK = ["gerencia", "planta", "produccion"];
  const CLIENTES = ["gerencia", "planta"];
  const TABLERO = ["gerencia", "planta", "vendedor"];
  const MI_JORNADA = ["vendedor"];
  const CUADRES = ["gerencia", "planta"];
  const CARTERA = ["gerencia", "planta"];
  const MI_CREDITOS = ["vendedor"];
  const AUDITORIA = ["gerencia"];
  const EXPORTACIONES = ["gerencia"];
  const RECUENTO = ["gerencia", "planta"];

  // Mientras se restaura la sesión guardada no se muestra el login
  if (restoringSession) {
    return (
      <div style={{ padding: "40px", textAlign: "center" }}>Cargando...</div>
    );
  }

  return (
    <BrowserRouter>
      {!user ? (
        <Login />
      ) : (
        <Layout>
          <Routes>
            <Route path="/" element={<Dashboard />} />

            <Route
              path="/tablero"
              element={
                <ProtectedRoute allowedRoles={TABLERO}>
                  <Board />
                </ProtectedRoute>
              }
            />

            <Route
              path="/recuento"
              element={
                <ProtectedRoute allowedRoles={RECUENTO}>
                  <Recuento />
                </ProtectedRoute>
              }
            />

            <Route
              path="/cartera"
              element={
                <ProtectedRoute allowedRoles={CARTERA}>
                  <Cartera />
                </ProtectedRoute>
              }
            />
            <Route
              path="/cartera/cliente/:id"
              element={
                <ProtectedRoute allowedRoles={CARTERA}>
                  <ClientAccount />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mis-creditos"
              element={
                <ProtectedRoute allowedRoles={MI_CREDITOS}>
                  <MyCredits />
                </ProtectedRoute>
              }
            />

            <Route
              path="/mi-jornada"
              element={
                <ProtectedRoute allowedRoles={MI_JORNADA}>
                  <MyJourney />
                </ProtectedRoute>
              }
            />
            <Route
              path="/cerrar-jornada"
              element={
                <ProtectedRoute allowedRoles={MI_JORNADA}>
                  <CloseJourney />
                </ProtectedRoute>
              }
            />
            <Route
              path="/mis-cuadres"
              element={
                <ProtectedRoute allowedRoles={MI_JORNADA}>
                  <MyClosings />
                </ProtectedRoute>
              }
            />

            <Route
              path="/cuadres"
              element={
                <ProtectedRoute allowedRoles={CUADRES}>
                  <Closings />
                </ProtectedRoute>
              }
            />
            <Route
              path="/cuadres/:id"
              element={
                <ProtectedRoute allowedRoles={CUADRES}>
                  <ClosingDetail />
                </ProtectedRoute>
              }
            />

            <Route
              path="/pedidos"
              element={
                <ProtectedRoute allowedRoles={PEDIDOS}>
                  <Orders />
                </ProtectedRoute>
              }
            />
            <Route
              path="/crear"
              element={
                <ProtectedRoute allowedRoles={PEDIDOS}>
                  <CreateOrder />
                </ProtectedRoute>
              }
            />
            <Route
              path="/productos"
              element={
                <ProtectedRoute allowedRoles={PRODUCTOS}>
                  <Products />
                </ProtectedRoute>
              }
            />
            <Route
              path="/stock"
              element={
                <ProtectedRoute allowedRoles={STOCK}>
                  <Stock />
                </ProtectedRoute>
              }
            />
            <Route
              path="/clientes"
              element={
                <ProtectedRoute allowedRoles={CLIENTES}>
                  <Clients />
                </ProtectedRoute>
              }
            />
            <Route
              path="/usuarios"
              element={
                <ProtectedRoute allowedRoles={USUARIOS}>
                  <Users />
                </ProtectedRoute>
              }
            />
            <Route
              path="/gastos"
              element={
                <ProtectedRoute allowedRoles={GASTOS}>
                  <Expenses />
                </ProtectedRoute>
              }
            />
            <Route
              path="/auditoria-pedidos"
              element={
                <ProtectedRoute allowedRoles={AUDITORIA}>
                  <OrderAudits />
                </ProtectedRoute>
              }
            />

            <Route
              path="/exportaciones"
              element={
                <ProtectedRoute allowedRoles={EXPORTACIONES}>
                  <Exports />
                </ProtectedRoute>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      )}
    </BrowserRouter>
  );
}