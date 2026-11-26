# Simulación de la Cúpula de Hierro Naval

**Asignatura:** Simulación de Computadores  
**Programa:** Ingeniería de Sistemas y Computación — UPTC (Seccional Sogamoso)  
**Docente:** Juan Camilo González Silva  
**Integrantes:**
- Haiver Jahir Trujillo Cruz
- Miguel Rivera

---

## 1. Enlaces de Despliegue y Código Fuente

- **Aplicativo web desplegado (ejecutable sin compilar):**  
  https://haivertc.github.io/Cupula-de-hierro-naval/
- **Repositorio del código fuente:**  
  https://github.com/Haivertc/Cupula-de-hierro-naval

---

## 2. Requisitos del Sistema

- Navegador web moderno actualizado (Google Chrome, Microsoft Edge, Firefox o Brave).
- Conexión a internet para acceder al aplicativo desplegado en GitHub Pages.
- **No requiere** instalación de entornos de desarrollo (IDE), compiladores ni librerías externas.

---

## 3. Pasos para Ejecutar el Aplicativo

### Modo A — Ejecución en línea (Recomendado)
1. Abrir el enlace https://haivertc.github.io/Cupula-de-hierro-naval/ en cualquier navegador web.
2. El simulador carga de inmediato en la pestaña **Simulación en Tiempo Real** listo para operar.

### Modo B — Ejecución local desde el código fuente
1. Clonar el repositorio o descargar el código fuente:
   ```bash
   git clone https://github.com/Haivertc/Cupula-de-hierro-naval.git
   cd Cupula-de-hierro-naval
   ```
2. Levantar un servidor HTTP local en la carpeta raíz (donde se encuentra `index.html`):
   ```bash
   python -m http.server 8000
   ```
3. Abrir `http://localhost:8000` en el navegador.  
   *(Nota: No abrir `index.html` mediante doble clic con protocolo `file://`, ya que los navegadores bloquean las importaciones de módulos ES6 por políticas de seguridad CORS).*

---

## 4. Corrida de Ejemplo y Verificación

1. **Pestaña 1 — Simulación en Tiempo Real:**
   - Conservar los parámetros base: `Modo = Estocástico`, `Semilla S₀ = 12345`, `Nₐ = 10 amenazas`, `Δt = 0.05 s`, `R_max = 25000 m`, `K_max = 12`, `τ_fc = 1.2 s`.
   - Presionar **Iniciar**. Se visualiza el barrido radar, la transición de estados de cada amenaza (`NO_DETECTADA` $\rightarrow$ `RASTRADA` $\rightarrow$ `EVALUADA` $\rightarrow$ `ENGANCHADA` $\rightarrow$ `NEUTRALIZADA` / `IMPACTO`) y la telemetría en tiempo real.
2. **Pestaña 2 — Validación Determinística:**
   - Presionar **Ejecutar Validación RK4** con `v₀ = 400 m/s`, `θ₀ = 45°`, `g = 9.80665 m/s²`.
   - Verifica la convergencia del integrador RK4 frente a la solución analítica en vacío (alcance exacto = `16315.4594 m`; error relativo de `7.122e-7%` para `Δt = 0.01 s`).
3. **Pestaña 3 — Experimento Monte Carlo:**
   - Configurar `N = 100` corridas y `Semilla S₀ = 12345`, y presionar **Ejecutar Experimento**.
   - Ejecuta `503` corridas totales (`Nₐ ∈ {5, 10, 20}` en modo determinístico y estocástico + análisis de sensibilidad de `τ_fc` con `Nₐ = 15`) y habilita la descarga de resultados en `.csv`.