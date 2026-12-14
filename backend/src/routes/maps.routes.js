const express = require("express");
const { getAutocomplete, getDeliveryQuote } = require("../controllers/maps.controller");

const router = express.Router();

router.get("/autocomplete", getAutocomplete);
router.post("/delivery-quote", getDeliveryQuote);

module.exports = router;
