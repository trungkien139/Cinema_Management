import React from "react";
import ReactDOM from "react-dom/client";
import { CustomerHomePage } from "./pages/customer/CustomerHomePage";
import { MockPaymentPage } from "./components/checkout/MockPaymentPage";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {window.location.pathname === "/mock-payment" ? (
      <MockPaymentPage />
    ) : (
      <CustomerHomePage />
    )}
  </React.StrictMode>
);
