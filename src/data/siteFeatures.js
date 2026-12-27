// Publish the pricing page only when its content and prices are ready.
// Direct local development access stays available while the public page is hidden.
export const pricingPagePublished = false;
export const pricingPageAvailable = pricingPagePublished || import.meta.env?.DEV === true;
