import { useState, useContext, useRef } from "react";
import { ProductContext } from "../../context/ProductContext";
import { AuthContext } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import Icons from "../../components/icons/Icons";
import EmptyState from "../../components/EmptyState/EmptyState";
import "./products.css";

export default function Products() {
  const { user } = useContext(AuthContext);
  const { addToast } = useToast();
  const {
    products,
    addProduct,
    updateProduct,
    updateProductImage,
    deleteProduct,
  } = useContext(ProductContext);

  const [form, setForm] = useState({
    id: null,
    name: "",
    price: "",
    image: null,
  });
  const [editing, setEditing] = useState(false);
  const [selectedImage, setSelectedImage] = useState(null);
  const [selectedImageName, setSelectedImageName] = useState("");
  const fileInputRef = useRef(null);

  // Modal de confirmación para eliminar (reemplaza al confirm() del navegador)
  const [productToDelete, setProductToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const deleteLock = useRef(false);

  if (user?.role !== "gerencia" && user?.role !== "planta") {
    return (
      <div style={{ padding: "20px", textAlign: "center" }}>
        <p>No tienes acceso a esta sección</p>
      </div>
    );
  }

  const handleChange = (e) => {
    setForm({ ...form, [e.target.name]: e.target.value });
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setSelectedImageName(file.name);
    try {
      const compressed = await compressImage(file);
      setSelectedImage(compressed);
      setForm((f) => ({ ...f, image: compressed }));
    } catch (error) {
      reportError({ code: "ERR-IMG-001", message: "No se pudo procesar la imagen", process: "Imagen de producto", error });
    }
  };

  const resetForm = () => {
    setForm({ id: null, name: "", price: "", image: null });
    setSelectedImage(null);
    setSelectedImageName("");
    setEditing(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  // El contexto ya muestra el toast de éxito/error de crear y actualizar
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.name || !form.price) {
      addToast("❌ Completa los datos del producto", "error");
      return;
    }

    let success;
    if (editing) {
      success = await updateProduct(form);
      if (success && selectedImage && form.id)
        await updateProductImage(form.id, selectedImage);
    } else {
      success = await addProduct(form);
    }

    if (success) resetForm();
  };

  const handleEdit = (product) => {
    setForm({
      id: product.id,
      name: product.name,
      price: product.price,
      image: product.image || null,
    });
    setSelectedImage(product.image || null);
    setEditing(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleDelete = (product) => {
    setProductToDelete(product);
  };

  const confirmDelete = async () => {
    if (deleteLock.current || !productToDelete) return;
    deleteLock.current = true;
    setDeleting(true);

    try {
      const ok = await deleteProduct(productToDelete.id);
      if (ok) {
        // Si se estaba editando justo este producto, limpia el formulario
        if (form.id === productToDelete.id) resetForm();
        setProductToDelete(null);
      }
    } finally {
      deleteLock.current = false;
      setDeleting(false);
    }
  };

  const cancelDelete = () => {
    if (deleting) return;
    setProductToDelete(null);
  };

  return (
    <div className="products-page">
      <h1>Productos</h1>

      <div className="products-form-card">
        <h3>{editing ? "Editar producto" : "Nuevo producto"}</h3>
        <form onSubmit={handleSubmit} className="products-form">
          <input
            name="name"
            placeholder="Nombre del producto"
            value={form.name}
            onChange={handleChange}
            className="products-input"
          />
          <input
            name="price"
            type="number"
            placeholder="Precio"
            value={form.price}
            onChange={handleChange}
            className="products-input"
          />

          <div className="photo-container">
            <label className="photo-label">
              <Icons.Image size={18} /> Imagen del producto
            </label>
            <div className="file-upload-wrapper">
              <label className="file-upload-label">
                <Icons.Upload size={16} />
                Seleccionar archivo
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  ref={fileInputRef}
                  className="file-input-hidden"
                />
              </label>
              {selectedImageName && (
                <span className="file-name">{selectedImageName}</span>
              )}
              {!selectedImageName && form.image && (
                <span className="file-name">Imagen actual cargada</span>
              )}
            </div>
            {(selectedImage || form.image) && (
              <div className="preview-container">
                <img
                  src={selectedImage || form.image}
                  alt="Preview"
                  className="preview-image"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedImage(null);
                    setSelectedImageName("");
                    setForm({ ...form, image: null });
                  }}
                  className="btn-remove"
                >
                  <Icons.X size={14} />
                  Eliminar imagen
                </button>
              </div>
            )}
          </div>

          <div className="btn-group">
            <button type="submit" className="btn-primary">
              {editing ? "Actualizar" : "Crear"}
            </button>
            {editing && (
              <button
                type="button"
                onClick={resetForm}
                className="btn-secondary"
              >
                Cancelar
              </button>
            )}
          </div>
        </form>
      </div>

      <h3>Lista de productos</h3>
      {products.length === 0 && (
        <EmptyState
          icon={<Icons.Package size={32} />}
          title="No hay productos"
          description="Agrega tu primer producto usando el formulario de arriba."
        />
      )}

      <div className="products-grid">
        {products.map((product) => (
          <ProductCard
            key={product.id}
            product={product}
            onEdit={handleEdit}
            onDelete={handleDelete}
          />
        ))}
      </div>

      {/* MODAL DE CONFIRMACIÓN PARA ELIMINAR */}
      {productToDelete && (
        <div className="products-confirm-overlay" onClick={cancelDelete}>
          <div
            className="products-confirm-box"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="products-confirm-icon">
              <Icons.Trash size={26} />
            </div>
            <h3 className="products-confirm-title">¿Eliminar producto?</h3>
            <p className="products-confirm-text">
              Se eliminará <strong>{productToDelete.name}</strong> de forma
              permanente. Esta acción no se puede deshacer.
            </p>
            <div className="products-confirm-buttons">
              <button
                className="products-confirm-cancel"
                onClick={cancelDelete}
                disabled={deleting}
              >
                Cancelar
              </button>
              <button
                className="products-confirm-danger"
                onClick={confirmDelete}
                disabled={deleting}
              >
                {deleting ? "Eliminando..." : "Sí, eliminar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================
// 🎨 TARJETA DE PRODUCTO - GRADIENTE PASTEL
// ============================================
function ProductCard({ product, onEdit, onDelete }) {
  const [expanded, setExpanded] = useState(false);

  // Colores pastel para el gradiente según stock
  const getGradientClass = (stock) => {
    if (stock <= 5) return "gradient-pastel-danger";
    if (stock <= 15) return "gradient-pastel-warning";
    return "gradient-pastel-success";
  };

  const getStockLabel = (stock) => {
    if (stock <= 5) return "⚠️ Stock crítico";
    if (stock <= 15) return "⚠️ Stock bajo";
    return "✅ Stock disponible";
  };

  return (
    <div className="product-card-gradient">
      {/* Cabecera con gradiente pastel */}
      <div
        className={`product-card-header ${getGradientClass(product.stock || 0)}`}
      >
        <div className="product-header-left">
          {product.image && (
            <img
              src={product.image}
              alt={product.name}
              className="product-header-image"
            />
          )}
          <div className="product-header-info">
            <h4 className="product-header-name">{product.name}</h4>
            <span className="product-header-price">
              ${(product.price || 0).toLocaleString()}
            </span>
          </div>
        </div>
        <div className="product-header-actions">
          <button className="product-btn-edit" onClick={() => onEdit(product)}>
            <Icons.Edit size={14} />
          </button>
          <button
            className="product-btn-delete"
            onClick={() => onDelete(product)}
          >
            <Icons.Trash size={14} />
          </button>
          <button
            className="product-btn-expand"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Icons.Cancel size={14} /> : <Icons.Plus size={14} />}
          </button>
        </div>
      </div>

      {/* Cuerpo de la tarjeta */}
      <div className="product-card-body">
        <div className="product-stock-info">
          <span className="product-stock-label">
            {getStockLabel(product.stock || 0)}
          </span>
          <span className="product-stock-number">{product.stock || 0} uds</span>
        </div>

        {/* Expansión - Detalles adicionales */}
        {expanded && (
          <div className="product-expanded">
            <div className="product-expanded-row">
              <span>
                <strong>Nombre:</strong> {product.name}
              </span>
            </div>
            <div className="product-expanded-row">
              <span>
                <strong>Precio:</strong> $
                {(product.price || 0).toLocaleString()}
              </span>
            </div>
            <div className="product-expanded-row">
              <span>
                <strong>Stock:</strong> {product.stock || 0} unidades
              </span>
            </div>
            {product.image && (
              <div className="product-expanded-image">
                <img src={product.image} alt={product.name} />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
