/**
 * APK de pruebas (`npm run build:android:staging`, variante `staging` de
 * Gradle, appId com.chiles.ventas.staging): igual que el de producción, pero
 * contra el ambiente de staging de Railway. Se instala junto al de producción.
 */
export const environment = {
  apiUrl: 'https://abastos-venta-staging.up.railway.app',
  capturaHabilitada: true,
  baseLocal: true,
  pruebas: true,
};
