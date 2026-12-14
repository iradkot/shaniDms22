require "base64"
require "json"
require "net/http"
require "spaceship"
require "time"
require "uri"

# Additive CI fallback. Never edit an existing App ID, revoke a certificate,
# or replace a profile. The caller validates and installs the downloaded CMS.
class WidgetProfile
  BUNDLE = "com.shanidms22.widgets".freeze
  STORE = "IOS_APP_STORE".freeze

  def self.install!(app_profile:, path:, api_key:)
    raise "App Store Connect credentials are unavailable" unless api_key
    token = api_key.is_a?(Hash) ? Spaceship::ConnectAPI::Token.create(**api_key.transform_keys(&:to_sym)) : api_key
    new(token).download(app_profile, path)
  end

  def initialize(token)
    @token = token
  end

  def download(app_profile, path)
    certificate = distribution_certificate(app_profile)
    bundle = widget_bundle
    profile = matching_profile(bundle, certificate) || create_profile(bundle, certificate)
    id = resource_id(profile, "profiles")
    downloaded = request("profiles/#{id}")
    raise "Unexpected widget profile" unless resource_id(downloaded, "profiles") == id && active?(downloaded)
    bytes = Base64.decode64(downloaded.fetch("attributes").fetch("profileContent"))
    raise "Missing widget profile content" if bytes.empty?
    File.open(path, "wb", 0o600) { |file| file.write(bytes) }
    path
  end

  private

  def distribution_certificate(app_profile)
    # Plist <data> can arrive as a binary string, a blob or a StringIO.
    entries = app_profile.fetch("DeveloperCertificates")
    raise "Expected one app distribution certificate" unless entries.length == 1
    entry = entries.first
    entry = entry.data if entry.respond_to?(:data)
    entry = entry.string if entry.respond_to?(:string)
    if entry.respond_to?(:read)
      entry.rewind if entry.respond_to?(:rewind)
      entry = entry.read
    end
    raise "Unreadable app distribution certificate" unless entry.is_a?(String) && !entry.empty?
    allowed = entry.b
    certificates = request("certificates", query: {
      "filter[certificateType]" => "DISTRIBUTION,IOS_DISTRIBUTION",
      "fields[certificates]" => "certificateContent,expirationDate",
      "limit" => "200"
    })
    match = certificates.find do |cert|
      values = cert.fetch("attributes")
      Time.iso8601(values.fetch("expirationDate")) > Time.now &&
        allowed == Base64.decode64(values.fetch("certificateContent"))
    end
    raise "No active Apple distribution certificate matches the app profile" unless match
    resource_id(match, "certificates")
  end

  def widget_bundle
    ids = request("bundleIds", query: {"filter[identifier]" => BUNDLE})
    bundle = ids.first || request("bundleIds", data: {
      type: "bundleIds", attributes: {identifier: BUNDLE, name: "ShaniDMS Widgets", platform: "IOS"}
    })
    attrs = bundle.fetch("attributes")
    unless attrs["identifier"] == BUNDLE && %w[IOS UNIVERSAL].include?(attrs["platform"])
      raise "Unexpected widget bundle identifier or platform"
    end
    resource_id(bundle, "bundleIds")
  end

  def active?(profile)
    values = profile.fetch("attributes")
    values["profileType"] == STORE && values["profileState"] == "ACTIVE" &&
      Time.iso8601(values.fetch("expirationDate")) > Time.now
  end

  def matching_profile(bundle, certificate)
    profiles = request("bundleIds/#{bundle}/profiles", query: {
      "fields[profiles]" => "profileType,profileState,expirationDate", "limit" => "200"
    })
    profiles.find do |profile|
      next false unless active?(profile)
      id = resource_id(profile, "profiles")
      request("profiles/#{id}/relationships/certificates").any? do |cert|
        resource_id(cert, "certificates") == certificate
      end
    end
  end

  def create_profile(bundle, certificate)
    request("profiles", data: {
      type: "profiles",
      attributes: {name: "ShaniDMS Widgets App Store #{Time.now.utc.strftime('%Y%m%d%H%M%S')}", profileType: STORE},
      relationships: {
        bundleId: {data: {type: "bundleIds", id: bundle}},
        certificates: {data: [{type: "certificates", id: certificate}]}
      }
    })
  end

  def resource_id(resource, type)
    id = resource["id"]
    raise "Invalid Apple #{type} resource" unless resource["type"] == type && id.is_a?(String) && id.match?(/\A[A-Za-z0-9_-]+\z/)
    id
  end

  def request(path, query: {}, data: nil)
    uri = URI("https://api.appstoreconnect.apple.com/v1/#{path}")
    uri.query = URI.encode_www_form(query) unless query.empty?
    req = data ? Net::HTTP::Post.new(uri) : Net::HTTP::Get.new(uri)
    req["Authorization"] = "Bearer #{@token.text}"
    req["Content-Type"] = "application/json"
    req.body = JSON.generate(data: data) if data
    response = Net::HTTP.start(uri.host, uri.port, use_ssl: true, open_timeout: 10, read_timeout: 30) do |client|
      client.request(req)
    end
    unless response.is_a?(Net::HTTPSuccess)
      raise "Apple widget signing failed at #{req.method} #{path.split('/').first} (HTTP #{response.code})"
    end
    result = JSON.parse(response.body)
    raise "Ambiguous paginated signing result" if result.dig("links", "next")
    result.fetch("data")
  rescue JSON::ParserError
    raise "Unexpected App Store Connect response", cause: nil
  end
end
