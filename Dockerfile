# Static site: nginx serves the game files. No build step needed.
FROM nginx:1.27-alpine
COPY index.html /usr/share/nginx/html/
COPY css /usr/share/nginx/html/css
COPY js /usr/share/nginx/html/js
COPY vendor /usr/share/nginx/html/vendor
COPY icons /usr/share/nginx/html/icons
COPY sw.js manifest.webmanifest /usr/share/nginx/html/
EXPOSE 80
