import { useEffect, useMemo, useState } from "react";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  setDoc,
} from "firebase/firestore";
import { auth, db, isFirebaseConfigured } from "./firebase";

const initialUnitForm = {
  name: "",
  property: "",
  rent: "",
  status: "vacant",
};

const initialTenantForm = {
  name: "",
  phone: "",
  unitId: "",
  startDate: "",
};

const initialPaymentForm = {
  tenantId: "",
  month: "",
  amount: "",
  status: "paid",
};

const initialAuthForm = {
  name: "",
  email: "",
  password: "",
};

function formatCurrency(amount) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

function formatMonth(monthValue) {
  if (!monthValue) {
    return "Not set";
  }

  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
  }).format(new Date(`${monthValue}-01`));
}

function getTodayMonth() {
  return new Date().toISOString().slice(0, 7);
}

function downloadCsv(filename, rows) {
  const csv = rows
    .map((row) => row.map((cell) => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(","))
    .join("\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

function App() {
  const [authMode, setAuthMode] = useState("login");
  const [authForm, setAuthForm] = useState(initialAuthForm);
  const [authError, setAuthError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState("");
  const [units, setUnits] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [payments, setPayments] = useState([]);
  const [unitForm, setUnitForm] = useState(initialUnitForm);
  const [tenantForm, setTenantForm] = useState(initialTenantForm);
  const [paymentForm, setPaymentForm] = useState(initialPaymentForm);
  const [editingUnitId, setEditingUnitId] = useState("");
  const [editingTenantId, setEditingTenantId] = useState("");
  const [editingPaymentId, setEditingPaymentId] = useState("");
  const [reportMonth, setReportMonth] = useState(getTodayMonth());

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setAuthLoading(false);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigured || !db || !user) {
      setUnits([]);
      setTenants([]);
      setPayments([]);
      setDataLoading(false);
      return undefined;
    }

    setDataLoading(true);
    setDataError("");

    const unitQuery = query(collection(db, "users", user.uid, "units"), orderBy("createdAt", "desc"));
    const tenantQuery = query(collection(db, "users", user.uid, "tenants"), orderBy("createdAt", "desc"));
    const paymentQuery = query(collection(db, "users", user.uid, "payments"), orderBy("month", "desc"));

    const unsubUnits = onSnapshot(
      unitQuery,
      (snapshot) => {
        setUnits(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
        setDataLoading(false);
      },
      () => {
        setDataError("Could not load units from Firestore.");
        setDataLoading(false);
      },
    );

    const unsubTenants = onSnapshot(
      tenantQuery,
      (snapshot) => {
        setTenants(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      },
      () => {
        setDataError("Could not load tenants from Firestore.");
      },
    );

    const unsubPayments = onSnapshot(
      paymentQuery,
      (snapshot) => {
        setPayments(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
      },
      () => {
        setDataError("Could not load payments from Firestore.");
      },
    );

    return () => {
      unsubUnits();
      unsubTenants();
      unsubPayments();
    };
  }, [user]);

  const currentMonth = getTodayMonth();
  const occupiedUnits = units.filter((unit) => unit.status === "occupied").length;
  const vacantUnits = units.filter((unit) => unit.status === "vacant").length;
  const monthlyRevenue = units
    .filter((unit) => unit.status === "occupied")
    .reduce((sum, unit) => sum + Number(unit.rent), 0);
  const currentMonthPayments = payments.filter((payment) => payment.month === currentMonth);
  const collectedRevenue = currentMonthPayments.reduce((sum, payment) => sum + Number(payment.amount), 0);

  const overdueTenants = useMemo(
    () =>
      tenants
        .map((tenant) => {
          const unit = units.find((item) => item.id === tenant.unitId);
          const tenantPayments = payments.filter(
            (payment) => payment.tenantId === tenant.id && payment.month === currentMonth,
          );
          const paidAmount = tenantPayments.reduce((sum, payment) => sum + Number(payment.amount), 0);
          const expected = Number(unit?.rent || 0);
          const latestStatus = tenantPayments[0]?.status || "pending";

          if (!unit || expected === 0 || paidAmount >= expected) {
            return null;
          }

          return {
            tenantId: tenant.id,
            tenantName: tenant.name,
            unitName: unit.name,
            dueAmount: Math.max(expected - paidAmount, 0),
            status: latestStatus,
          };
        })
        .filter(Boolean),
    [currentMonth, payments, tenants, units],
  );

  const reportPayments = payments.filter((payment) => payment.month === reportMonth);
  const reportCollected = reportPayments.reduce((sum, payment) => sum + Number(payment.amount), 0);
  const reportPending = tenants.reduce((count, tenant) => {
    const unit = units.find((item) => item.id === tenant.unitId);
    if (!unit) {
      return count;
    }

    const paidAmount = reportPayments
      .filter((payment) => payment.tenantId === tenant.id)
      .reduce((sum, payment) => sum + Number(payment.amount), 0);

    return paidAmount < Number(unit.rent) ? count + 1 : count;
  }, 0);

  const updateForm = (setter) => (event) => {
    const { name, value } = event.target;
    setter((current) => ({ ...current, [name]: value }));
  };

  const resetUnitEditor = () => {
    setUnitForm(initialUnitForm);
    setEditingUnitId("");
  };

  const resetTenantEditor = () => {
    setTenantForm(initialTenantForm);
    setEditingTenantId("");
  };

  const resetPaymentEditor = () => {
    setPaymentForm(initialPaymentForm);
    setEditingPaymentId("");
  };

  const saveUnitStatus = async (unitId, status) => {
    if (!db || !user || !unitId) {
      return;
    }

    const existing = units.find((item) => item.id === unitId);
    if (!existing) {
      return;
    }

    await setDoc(
      doc(db, "users", user.uid, "units", unitId),
      {
        ...existing,
        status,
      },
      { merge: true },
    );
  };

  const handleAuthSubmit = async (event) => {
    event.preventDefault();
    if (!auth || !isFirebaseConfigured) {
      setAuthError("Firebase is not configured yet. Add your Vite Firebase keys first.");
      return;
    }

    const email = authForm.email.trim().toLowerCase();
    const password = authForm.password.trim();

    try {
      setAuthError("");
      setStatusMessage("");

      if (authMode === "signup") {
        const credential = await createUserWithEmailAndPassword(auth, email, password);
        await updateProfile(credential.user, { displayName: authForm.name.trim() });
        setUser({ ...credential.user, displayName: authForm.name.trim() });
        setStatusMessage("Workspace created successfully.");
      } else {
        await signInWithEmailAndPassword(auth, email, password);
        setStatusMessage("Logged in successfully.");
      }

      setAuthForm(initialAuthForm);
    } catch (error) {
      setAuthError(error.message || "Authentication failed.");
    }
  };

  const handleUnitSubmit = async (event) => {
    event.preventDefault();
    if (!db || !user) {
      return;
    }

    const payload = {
      name: unitForm.name.trim(),
      property: unitForm.property.trim(),
      rent: Number(unitForm.rent),
      status: unitForm.status,
      createdAt: Date.now(),
    };

    try {
      if (editingUnitId) {
        await setDoc(doc(db, "users", user.uid, "units", editingUnitId), payload, { merge: true });
      } else {
        await addDoc(collection(db, "users", user.uid, "units"), payload);
      }

      resetUnitEditor();
    } catch (error) {
      setDataError(error.message || "Could not save unit.");
    }
  };

  const handleTenantSubmit = async (event) => {
    event.preventDefault();
    if (!db || !user) {
      return;
    }

    const previousTenant = tenants.find((tenant) => tenant.id === editingTenantId);
    const payload = {
      name: tenantForm.name.trim(),
      phone: tenantForm.phone.trim(),
      unitId: tenantForm.unitId,
      startDate: tenantForm.startDate,
      createdAt: previousTenant?.createdAt || Date.now(),
    };

    try {
      if (editingTenantId) {
        await setDoc(doc(db, "users", user.uid, "tenants", editingTenantId), payload, { merge: true });
      } else {
        await addDoc(collection(db, "users", user.uid, "tenants"), payload);
      }

      await saveUnitStatus(tenantForm.unitId, "occupied");

      if (previousTenant?.unitId && previousTenant.unitId !== tenantForm.unitId) {
        const anotherTenantAssigned = tenants.some(
          (tenant) => tenant.id !== editingTenantId && tenant.unitId === previousTenant.unitId,
        );
        await saveUnitStatus(previousTenant.unitId, anotherTenantAssigned ? "occupied" : "vacant");
      }

      resetTenantEditor();
    } catch (error) {
      setDataError(error.message || "Could not save tenant.");
    }
  };

  const handlePaymentSubmit = async (event) => {
    event.preventDefault();
    if (!db || !user) {
      return;
    }

    const previousPayment = payments.find((payment) => payment.id === editingPaymentId);
    const payload = {
      tenantId: paymentForm.tenantId,
      month: paymentForm.month,
      amount: Number(paymentForm.amount),
      status: paymentForm.status,
      createdAt: previousPayment?.createdAt || Date.now(),
    };

    try {
      if (editingPaymentId) {
        await setDoc(doc(db, "users", user.uid, "payments", editingPaymentId), payload, { merge: true });
      } else {
        await addDoc(collection(db, "users", user.uid, "payments"), payload);
      }

      resetPaymentEditor();
    } catch (error) {
      setDataError(error.message || "Could not save payment.");
    }
  };

  const startUnitEdit = (unit) => {
    setEditingUnitId(unit.id);
    setUnitForm({
      name: unit.name,
      property: unit.property,
      rent: String(unit.rent),
      status: unit.status,
    });
  };

  const startTenantEdit = (tenant) => {
    setEditingTenantId(tenant.id);
    setTenantForm({
      name: tenant.name,
      phone: tenant.phone,
      unitId: tenant.unitId,
      startDate: tenant.startDate,
    });
  };

  const startPaymentEdit = (payment) => {
    setEditingPaymentId(payment.id);
    setPaymentForm({
      tenantId: payment.tenantId,
      month: payment.month,
      amount: String(payment.amount),
      status: payment.status,
    });
  };

  const deleteUnit = async (unitId) => {
    if (!db || !user) {
      return;
    }

    try {
      await deleteDoc(doc(db, "users", user.uid, "units", unitId));

      const affectedTenants = tenants.filter((tenant) => tenant.unitId === unitId);
      await Promise.all(
        affectedTenants.map((tenant) =>
          setDoc(doc(db, "users", user.uid, "tenants", tenant.id), { unitId: "" }, { merge: true }),
        ),
      );

      if (editingUnitId === unitId) {
        resetUnitEditor();
      }
    } catch (error) {
      setDataError(error.message || "Could not delete unit.");
    }
  };

  const deleteTenant = async (tenantId) => {
    if (!db || !user) {
      return;
    }

    try {
      const tenant = tenants.find((item) => item.id === tenantId);
      await deleteDoc(doc(db, "users", user.uid, "tenants", tenantId));

      const tenantPayments = payments.filter((payment) => payment.tenantId === tenantId);
      await Promise.all(
        tenantPayments.map((payment) => deleteDoc(doc(db, "users", user.uid, "payments", payment.id))),
      );

      if (tenant?.unitId) {
        const anotherTenantAssigned = tenants.some(
          (item) => item.id !== tenantId && item.unitId === tenant.unitId,
        );
        await saveUnitStatus(tenant.unitId, anotherTenantAssigned ? "occupied" : "vacant");
      }

      if (editingTenantId === tenantId) {
        resetTenantEditor();
      }
    } catch (error) {
      setDataError(error.message || "Could not delete tenant.");
    }
  };

  const deletePayment = async (paymentId) => {
    if (!db || !user) {
      return;
    }

    try {
      await deleteDoc(doc(db, "users", user.uid, "payments", paymentId));
      if (editingPaymentId === paymentId) {
        resetPaymentEditor();
      }
    } catch (error) {
      setDataError(error.message || "Could not delete payment.");
    }
  };

  const exportReport = () => {
    const rows = [
      ["Tenant", "Unit", "Month", "Expected Rent", "Collected", "Balance"],
      ...tenants.map((tenant) => {
        const unit = units.find((item) => item.id === tenant.unitId);
        const collected = payments
          .filter((payment) => payment.tenantId === tenant.id && payment.month === reportMonth)
          .reduce((sum, payment) => sum + Number(payment.amount), 0);
        const expected = Number(unit?.rent || 0);

        return [
          tenant.name,
          unit?.name || "Unassigned",
          reportMonth,
          expected,
          collected,
          Math.max(expected - collected, 0),
        ];
      }),
    ];

    downloadCsv(`rentora-report-${reportMonth}.csv`, rows);
  };

  if (!isFirebaseConfigured) {
    return (
      <div className="auth-page">
        <section className="auth-card">
          <div className="auth-copy">
            <p className="eyebrow">Firebase Setup</p>
            <h1>Connect your Firebase project to enable real auth and cloud data.</h1>
            <p className="hero-copy">
              Copy `.env.example` to `.env`, add your Firebase web app keys, then restart the Vite server.
            </p>
          </div>
          <div className="auth-form">
            <p className="error-text">Firebase configuration is missing.</p>
            <p className="hero-copy compact">
              Required vars: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`,
              `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`,
              `VITE_FIREBASE_MESSAGING_SENDER_ID`, and `VITE_FIREBASE_APP_ID`.
            </p>
          </div>
        </section>
      </div>
    );
  }

  if (authLoading) {
    return <div className="app-shell"><div className="panel empty-state">Checking your Firebase session...</div></div>;
  }

  if (!user) {
    return (
      <div className="auth-page">
        <section className="auth-card">
          <div className="auth-copy">
            <p className="eyebrow">Rentora Workspace</p>
            <h1>Run your tenant rent management with Firebase Auth and Firestore.</h1>
            <p className="hero-copy">
              Create an account or sign in to keep properties, tenants, payments, and reports synced through Firebase.
            </p>
            <div className="auth-badges">
              <span className="badge">Firebase login</span>
              <span className="badge">Cloud Firestore</span>
              <span className="badge">CSV reports</span>
            </div>
          </div>

          <form className="auth-form" onSubmit={handleAuthSubmit}>
            <div className="mode-toggle">
              <button type="button" className={authMode === "login" ? "toggle-btn active" : "toggle-btn"} onClick={() => { setAuthMode("login"); setAuthError(""); }}>
                Login
              </button>
              <button type="button" className={authMode === "signup" ? "toggle-btn active" : "toggle-btn"} onClick={() => { setAuthMode("signup"); setAuthError(""); }}>
                Create account
              </button>
            </div>

            {authMode === "signup" ? (
              <label>
                Full name
                <input name="name" value={authForm.name} onChange={updateForm(setAuthForm)} placeholder="Property manager name" required />
              </label>
            ) : null}

            <label>
              Email
              <input name="email" type="email" value={authForm.email} onChange={updateForm(setAuthForm)} placeholder="manager@example.com" required />
            </label>

            <label>
              Password
              <input name="password" type="password" value={authForm.password} onChange={updateForm(setAuthForm)} placeholder="Enter password" required />
            </label>

            {authError ? <p className="error-text">{authError}</p> : null}
            {statusMessage ? <p className="success-text">{statusMessage}</p> : null}

            <button type="submit" className="primary-btn full-width">
              {authMode === "signup" ? "Create workspace" : "Login"}
            </button>
          </form>
        </section>
      </div>
    );
  }

  const sortedPayments = [...payments].sort((left, right) => right.month.localeCompare(left.month));

  return (
    <div className="app-shell">
      <header className="hero">
        <div>
          <p className="eyebrow">Tenant Rent Management</p>
          <h1>Track properties, overdue balances, and rent collections.</h1>
          <p className="hero-copy">
            Welcome back, {user.displayName || "Manager"}. Your workspace is now stored in Firebase.
          </p>
        </div>
        <div className="hero-card">
          <p className="hero-card-label">This month</p>
          <p className="hero-card-value">{formatCurrency(collectedRevenue)}</p>
          <p className="hero-card-meta">{overdueTenants.length} tenant accounts are overdue</p>
          <button type="button" className="ghost-btn light" onClick={() => signOut(auth)}>
            Logout
          </button>
        </div>
      </header>

      <main className="grid-layout">
        <section className="panel metrics-panel">
          <div className="panel-heading">
            <h2>Overview</h2>
            <span className="badge">Live summary</span>
          </div>
          <div className="metrics-grid">
            <article className="metric-card"><span>Total units</span><strong>{units.length}</strong></article>
            <article className="metric-card"><span>Occupied</span><strong>{occupiedUnits}</strong></article>
            <article className="metric-card"><span>Vacant</span><strong>{vacantUnits}</strong></article>
            <article className="metric-card"><span>Monthly rent</span><strong>{formatCurrency(monthlyRevenue)}</strong></article>
            <article className="metric-card"><span>Collected</span><strong>{formatCurrency(collectedRevenue)}</strong></article>
            <article className="metric-card"><span>Overdue accounts</span><strong>{overdueTenants.length}</strong></article>
          </div>
          {dataLoading ? <p className="inline-note">Syncing workspace from Firestore...</p> : null}
          {dataError ? <p className="error-text">{dataError}</p> : null}
        </section>

        <section className="panel wide-panel">
          <div className="panel-heading">
            <h2>Reports and alerts</h2>
            <span className="badge muted">Month-wise summary</span>
          </div>
          <div className="reports-grid">
            <div className="report-card emphasis">
              <span>Report month</span>
              <input type="month" value={reportMonth} onChange={(event) => setReportMonth(event.target.value)} />
              <button type="button" className="ghost-btn" onClick={exportReport}>Export CSV</button>
            </div>
            <div className="report-card"><span>Collected in report</span><strong>{formatCurrency(reportCollected)}</strong></div>
            <div className="report-card"><span>Pending in report</span><strong>{reportPending}</strong></div>
            <div className="report-card"><span>Current overdue total</span><strong>{formatCurrency(overdueTenants.reduce((sum, item) => sum + item.dueAmount, 0))}</strong></div>
          </div>
          {overdueTenants.length ? (
            <div className="alert-list">
              {overdueTenants.map((item) => (
                <article key={item.tenantId} className="alert-card">
                  <div><span>Tenant</span><strong>{item.tenantName}</strong></div>
                  <div><span>Unit</span><strong>{item.unitName}</strong></div>
                  <div><span>Due amount</span><strong>{formatCurrency(item.dueAmount)}</strong></div>
                  <div><span>Status</span><strong className={`status-pill status-${item.status}`}>{item.status}</strong></div>
                </article>
              ))}
            </div>
          ) : (
            <div className="card-list empty-state">No overdue tenants for the current month.</div>
          )}
        </section>

        <section className="panel">
          <div className="panel-heading"><h2>{editingUnitId ? "Edit property unit" : "Add property unit"}</h2><span className="badge muted">Units</span></div>
          <form className="form-grid" onSubmit={handleUnitSubmit}>
            <label>Unit name<input name="name" value={unitForm.name} onChange={updateForm(setUnitForm)} placeholder="Flat A-101" required /></label>
            <label>Property<input name="property" value={unitForm.property} onChange={updateForm(setUnitForm)} placeholder="Sunrise Residency" required /></label>
            <label>Monthly rent<input name="rent" type="number" min="0" value={unitForm.rent} onChange={updateForm(setUnitForm)} placeholder="12000" required /></label>
            <label>Status<select name="status" value={unitForm.status} onChange={updateForm(setUnitForm)}><option value="vacant">Vacant</option><option value="occupied">Occupied</option></select></label>
            <div className="action-row"><button type="submit" className="primary-btn">{editingUnitId ? "Update unit" : "Save unit"}</button>{editingUnitId ? <button type="button" className="ghost-btn" onClick={resetUnitEditor}>Cancel</button> : null}</div>
          </form>
        </section>

        <section className="panel">
          <div className="panel-heading"><h2>{editingTenantId ? "Edit tenant" : "Add tenant"}</h2><span className="badge muted">Tenants</span></div>
          <form className="form-grid" onSubmit={handleTenantSubmit}>
            <label>Tenant name<input name="name" value={tenantForm.name} onChange={updateForm(setTenantForm)} placeholder="Aarav Sharma" required /></label>
            <label>Phone<input name="phone" type="tel" value={tenantForm.phone} onChange={updateForm(setTenantForm)} placeholder="+91 9876543210" required /></label>
            <label>Unit<select name="unitId" value={tenantForm.unitId} onChange={updateForm(setTenantForm)} required><option value="">Select a unit</option>{units.map((unit) => <option key={unit.id} value={unit.id}>{unit.name} - {unit.property}</option>)}</select></label>
            <label>Start date<input name="startDate" type="date" value={tenantForm.startDate} onChange={updateForm(setTenantForm)} required /></label>
            <div className="action-row"><button type="submit" className="primary-btn">{editingTenantId ? "Update tenant" : "Add tenant"}</button>{editingTenantId ? <button type="button" className="ghost-btn" onClick={resetTenantEditor}>Cancel</button> : null}</div>
          </form>
        </section>

        <section className="panel">
          <div className="panel-heading"><h2>{editingPaymentId ? "Edit payment" : "Record rent payment"}</h2><span className="badge muted">Payments</span></div>
          <form className="form-grid" onSubmit={handlePaymentSubmit}>
            <label>Tenant<select name="tenantId" value={paymentForm.tenantId} onChange={updateForm(setPaymentForm)} required><option value="">Select a tenant</option>{tenants.map((tenant) => <option key={tenant.id} value={tenant.id}>{tenant.name}</option>)}</select></label>
            <label>Month<input name="month" type="month" value={paymentForm.month} onChange={updateForm(setPaymentForm)} required /></label>
            <label>Amount paid<input name="amount" type="number" min="0" value={paymentForm.amount} onChange={updateForm(setPaymentForm)} placeholder="12000" required /></label>
            <label>Payment status<select name="status" value={paymentForm.status} onChange={updateForm(setPaymentForm)}><option value="paid">Paid</option><option value="partial">Partial</option><option value="pending">Pending</option></select></label>
            <div className="action-row"><button type="submit" className="primary-btn">{editingPaymentId ? "Update payment" : "Record payment"}</button>{editingPaymentId ? <button type="button" className="ghost-btn" onClick={resetPaymentEditor}>Cancel</button> : null}</div>
          </form>
        </section>

        <section className="panel wide-panel">
          <div className="panel-heading"><h2>Units</h2><span className="badge">{units.length} listed</span></div>
          {units.length ? <div className="card-list">{units.map((unit) => <article key={unit.id} className="record-card"><div><span>Unit</span><strong>{unit.name}</strong></div><div><span>Property</span><strong>{unit.property}</strong></div><div><span>Monthly rent</span><strong>{formatCurrency(unit.rent)}</strong></div><div><span>Status</span><strong className={`status-pill status-${unit.status}`}>{unit.status}</strong></div><div className="card-actions"><button type="button" className="ghost-btn" onClick={() => startUnitEdit(unit)}>Edit</button><button type="button" className="ghost-btn danger" onClick={() => deleteUnit(unit.id)}>Delete</button></div></article>)}</div> : <div className="card-list empty-state">Add your first property unit to begin.</div>}
        </section>

        <section className="panel wide-panel">
          <div className="panel-heading"><h2>Tenants</h2><span className="badge">{tenants.length} active</span></div>
          {tenants.length ? <div className="card-list">{tenants.map((tenant) => { const unit = units.find((item) => item.id === tenant.unitId); return <article key={tenant.id} className="record-card"><div><span>Tenant</span><strong>{tenant.name}</strong></div><div><span>Phone</span><strong>{tenant.phone}</strong></div><div><span>Assigned unit</span><strong>{unit ? unit.name : "Unassigned"}</strong></div><div><span>Start date</span><strong>{tenant.startDate}</strong></div><div className="card-actions"><button type="button" className="ghost-btn" onClick={() => startTenantEdit(tenant)}>Edit</button><button type="button" className="ghost-btn danger" onClick={() => deleteTenant(tenant.id)}>Delete</button></div></article>; })}</div> : <div className="card-list empty-state">Tenants assigned to units will appear here.</div>}
        </section>

        <section className="panel wide-panel">
          <div className="panel-heading"><h2>Payment history</h2><span className="badge">Recent updates</span></div>
          {sortedPayments.length ? <div className="card-list">{sortedPayments.map((payment) => { const tenant = tenants.find((item) => item.id === payment.tenantId); return <article key={payment.id} className="record-card"><div><span>Tenant</span><strong>{tenant ? tenant.name : "Unknown tenant"}</strong></div><div><span>Month</span><strong>{formatMonth(payment.month)}</strong></div><div><span>Amount</span><strong>{formatCurrency(payment.amount)}</strong></div><div><span>Status</span><strong className={`status-pill status-${payment.status}`}>{payment.status}</strong></div><div className="card-actions"><button type="button" className="ghost-btn" onClick={() => startPaymentEdit(payment)}>Edit</button><button type="button" className="ghost-btn danger" onClick={() => deletePayment(payment.id)}>Delete</button></div></article>; })}</div> : <div className="card-list empty-state">No payments recorded yet.</div>}
        </section>
      </main>
    </div>
  );
}

export default App;
